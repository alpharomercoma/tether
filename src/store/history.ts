/**
 * Local message history.
 *
 * Each device keeps its own complete copy — there is no server holding the canonical
 * one. Messages are append-only and carry a per-device counter, so reconciling two
 * copies after a disconnect is just "tell me what you have, I will send the rest".
 * With two devices and no edits or deletes, that is enough; a CRDT would be overkill.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'

export const HISTORY_DB_NAME = 'tether-history'
const DB_VERSION = 1

export type MessageKind = 'text' | 'file' | 'clip'

export interface Message {
  /** `${deviceId}:${counter}`. Stable across devices, so re-delivery is idempotent. */
  id: string
  /** The device that wrote it. */
  deviceId: string
  /** Monotonic per device. Together with deviceId this orders the log. */
  counter: number
  kind: MessageKind
  /** Text content, or the file name for a `file` message. */
  body: string
  sentAt: number
  /**
   * Marks a message the user asked not to keep. Storage refuses these outright, so the
   * promise holds even if a call site forgets to check — see {@link History.append}.
   */
  ephemeral?: boolean
  /** Present on `file` messages. */
  file?: {
    size: number
    mimeType: string
    /** Where the received bytes were saved, if they can be re-opened later. */
    storedName?: string
  }
}

/** The highest counter held for each device, as sent to a peer to start a backfill. */
export type Marks = Record<string, number>

interface HistoryDB extends DBSchema {
  messages: {
    key: string
    value: Message
    indexes: { sentAt: number; device: [string, number] }
  }
}

export interface History {
  /**
   * Stores a message. Writing the same id twice is a no-op, which backfill relies on.
   * A message marked `ephemeral` is dropped rather than written — that is what makes
   * "not saved" a property of the store rather than a rule call sites must remember.
   */
  append(message: Message): Promise<void>
  /** The newest `limit` messages, oldest first so the UI can render top-down. */
  recent(limit: number): Promise<Message[]>
  /** The counter to stamp on this device's next message. */
  nextCounter(deviceId: string): Promise<number>
  /** What this device holds, by author. Sent to a peer so it can compute the gap. */
  highWaterMarks(): Promise<Marks>
  /** Everything this device holds that a peer at `marks` has not seen. */
  since(marks: Marks): Promise<Message[]>
  /** Wipes local history. The peer is asked to do the same, but cannot be made to. */
  clearAll(): Promise<void>
  close(): void
}

/**
 * Opens a history. The name is a parameter so tests can stand up two independent
 * devices in one process and watch them converge.
 */
export function openHistory(name: string = HISTORY_DB_NAME): History {
  let connection: Promise<IDBPDatabase<HistoryDB>> | undefined

  const db = () => {
    connection ??= openDB<HistoryDB>(name, DB_VERSION, {
      upgrade(created) {
        const messages = created.createObjectStore('messages', { keyPath: 'id' })
        messages.createIndex('sentAt', 'sentAt')
        messages.createIndex('device', ['deviceId', 'counter'])
      },
    })
    return connection
  }

  return {
    async append(message) {
      if (message.ephemeral) {
        // Reached only by a bug or a peer that ignored the flag. Dropping is fail-safe;
        // throwing here would let one bad message break a whole backfill batch.
        console.warn('tether: refused to store a message marked as not saved')
        return
      }
      await (await db()).put('messages', message)
    },

    async recent(limit) {
      // Walk backwards from the newest and stop at `limit`, so opening the app costs
      // the same after a year of history as it does on day one.
      const newestFirst: Message[] = []
      let cursor = await (
        await db()
      )
        .transaction('messages')
        .store.index('sentAt')
        .openCursor(null, 'prev')

      while (cursor && newestFirst.length < limit) {
        newestFirst.push(cursor.value)
        cursor = await cursor.continue()
      }

      return newestFirst.reverse()
    },

    async nextCounter(deviceId) {
      const cursor = await (
        await db()
      )
        .transaction('messages')
        .store.index('device')
        .openCursor(
          IDBKeyRange.bound([deviceId, 0], [deviceId, Number.MAX_SAFE_INTEGER]),
          'prev',
        )

      return cursor ? cursor.value.counter + 1 : 1
    },

    async highWaterMarks() {
      const marks: Marks = {}
      for (const message of await (await db()).getAll('messages')) {
        marks[message.deviceId] = Math.max(marks[message.deviceId] ?? 0, message.counter)
      }
      return marks
    },

    async since(marks) {
      const all = await (await db()).getAllFromIndex('messages', 'sentAt')
      // A device absent from `marks` is one the peer has never heard of, so everything
      // it wrote is missing — hence the `?? 0` rather than skipping it.
      return all.filter(message => message.counter > (marks[message.deviceId] ?? 0))
    },

    async clearAll() {
      await (await db()).clear('messages')
    },

    close() {
      void connection?.then(open => open.close())
      connection = undefined
    },
  }
}
