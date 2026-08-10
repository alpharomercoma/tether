/**
 * Where incoming bytes land.
 *
 * They stream to disk rather than piling up in memory, because the receiving device is
 * usually the phone and Chrome for Android has no `showSaveFilePicker` — a large file
 * assembled as one Blob would simply run the tab out of memory. OPFS is supported
 * everywhere Tether runs, including iOS Safari, so it is the reliable landing spot.
 */
import type { Bytes } from '../bytes'

export interface Sink {
  write(chunk: Bytes): Promise<void>
  /** Closes the sink and hands back everything written. */
  finish(): Promise<Blob>
  /** Discards a partial transfer, leaving nothing behind. */
  abort(): Promise<void>
  /** Where the bytes ended up, when that outlives the session. */
  storedName?: string
}

/** Streams to the origin-private file system. Used for real transfers. */
export async function createOpfsSink(fileName: string): Promise<Sink> {
  const root = await navigator.storage.getDirectory()
  const scratch = await root.getDirectoryHandle('incoming', { create: true })

  // Names come from the other device, so they cannot be trusted as path components.
  const safeName = `${Date.now()}-${fileName.replace(/[^\w.-]+/g, '_')}`.slice(0, 120)
  const handle = await scratch.getFileHandle(safeName, { create: true })
  const writable = await handle.createWritable()

  return {
    storedName: safeName,

    async write(chunk) {
      await writable.write(chunk)
    },

    async finish() {
      await writable.close()
      return handle.getFile()
    },

    async abort() {
      try {
        await writable.abort()
      } finally {
        await scratch.removeEntry(safeName).catch(() => {})
      }
    },
  }
}

/** Keeps everything in memory. For tests, and for payloads known to be small. */
export function createMemorySink(): Sink {
  let parts: BlobPart[] = []

  return {
    async write(chunk) {
      // Copy: the caller may reuse its buffer for the next chunk.
      parts.push(new Uint8Array(chunk).buffer as ArrayBuffer)
    },
    async finish() {
      const blob = new Blob(parts)
      parts = []
      return blob
    },
    async abort() {
      parts = []
    },
  }
}

/**
 * Re-opens a file received in an earlier session. Returns undefined when it is gone —
 * the browser may evict origin storage, and claiming otherwise would be a lie.
 */
export async function openReceived(storedName: string): Promise<File | undefined> {
  try {
    const root = await navigator.storage.getDirectory()
    const scratch = await root.getDirectoryHandle('incoming')
    return await (await scratch.getFileHandle(storedName)).getFile()
  } catch {
    return undefined
  }
}

/** Frees anything left in OPFS by transfers that never completed. */
export async function clearIncoming(): Promise<void> {
  const root = await navigator.storage.getDirectory()
  await root.removeEntry('incoming', { recursive: true }).catch(() => {})
}
