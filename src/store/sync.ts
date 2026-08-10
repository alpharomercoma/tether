/**
 * History reconciliation.
 *
 * Whenever a link comes up, each side announces the highest counter it holds per
 * device and the other replies with whatever is missing. One round trip, symmetric,
 * and safe to repeat — message ids are stable, so a redelivered message overwrites
 * itself rather than appearing twice.
 *
 * This is what makes an offline gap harmless: nothing is queued anywhere, both copies
 * simply catch up the next time the devices see each other.
 */
import { decode, encode } from '../bytes'
import type { Link } from '../transport/link'
import type { History, Marks, Message } from './history'

type SyncEnvelope =
  | { type: 'marks'; marks: Marks }
  | { type: 'backfill'; messages: Message[] }
  /** Announces what this device currently calls itself, so renames propagate. */
  | { type: 'hello'; name: string }

export interface SyncOptions {
  link: Link
  history: History
  /** What this device currently calls itself, announced on every connection. */
  deviceName?: string
  /** Called with each batch that arrived from the peer, for redrawing. */
  onMessages?: (messages: Message[]) => void
  /**
   * Called with the peer's current name. Renaming a device would otherwise only
   * change the label on that device, leaving the peer showing whatever it captured
   * when the two were first paired.
   */
  onPeerName?: (name: string) => void
}

/** Starts reconciling over `link`. Returns a function that detaches everything. */
export function startSync({
  link,
  history,
  deviceName,
  onMessages,
  onPeerName,
}: SyncOptions): () => void {
  const send = (envelope: SyncEnvelope) =>
    link.send('sync', encode(JSON.stringify(envelope))).catch(error => {
      // A peer that vanished mid-exchange is ordinary; the next connection retries.
      console.warn('tether: sync send failed', error)
    })

  const announce = async () => {
    if (deviceName) await send({ type: 'hello', name: deviceName })
    await send({ type: 'marks', marks: await history.highWaterMarks() })
  }

  const offMessage = link.on('sync', data => {
    void handle(parse(decode(data)))
  })

  const offState = link.onStateChange(state => {
    if (state === 'connected') void announce()
  })

  async function handle(envelope: SyncEnvelope | undefined) {
    if (!envelope) return

    if (envelope.type === 'hello') {
      if (envelope.name) onPeerName?.(envelope.name)
      return
    }

    if (envelope.type === 'marks') {
      const missing = await history.since(envelope.marks)
      if (missing.length) await send({ type: 'backfill', messages: missing })
      return
    }

    for (const message of envelope.messages) await history.append(message)
    if (envelope.messages.length) onMessages?.(envelope.messages)
  }

  // A link that was already up when sync started still needs its opening announcement.
  if (link.state === 'connected') void announce()

  return () => {
    offMessage()
    offState()
  }
}

function parse(text: string): SyncEnvelope | undefined {
  try {
    const value = JSON.parse(text) as SyncEnvelope
    const known: SyncEnvelope['type'][] = ['marks', 'backfill', 'hello']
    if (known.includes(value?.type)) return value
  } catch {
    // Unreadable sync traffic means a version mismatch or corruption. Dropping it
    // costs one reconciliation round; acting on it could corrupt the log.
  }
  console.warn('tether: ignored an unrecognised sync message')
  return undefined
}
