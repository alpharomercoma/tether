/**
 * A live connection to one paired device.
 *
 * Two implementations satisfy this: {@link ./relay-link} discovers the peer through a
 * public relay, and {@link ./qr-link} does it by scanning a code when there is no
 * internet at all. Nothing above this interface knows or cares which one it got.
 */
import type { JsonValue } from 'trystero'
import type { Bytes } from '../bytes'

export type LinkState = 'connecting' | 'connected' | 'disconnected'

/**
 * Logical streams multiplexed over the one connection.
 *
 * - `chat` — text messages
 * - `file` — one sealed slice of a transfer; see {@link ../files}
 * - `clip` — clipboard contents
 * - `sync` — history reconciliation on reconnect
 */
export type Channel = 'chat' | 'file' | 'clip' | 'sync'

/**
 * Routing information sent alongside a payload.
 *
 * This rides the DTLS-encrypted channel but is *not* sealed by the app layer, because
 * the receiver needs it to describe an incoming transfer before the bytes finish
 * arriving. Keep anything genuinely sensitive inside the sealed payload instead.
 */
export type Meta = Record<string, JsonValue>

export interface SendOptions {
  metadata?: Meta
  onProgress?: (fraction: number) => void
  signal?: AbortSignal
}

export type MessageHandler = (data: Bytes, meta: Meta) => void
export type ProgressHandler = (fraction: number, meta: Meta) => void
export type StateHandler = (state: LinkState) => void

/** Every `on*` method returns a function that removes the handler it registered. */
export interface Link {
  readonly state: LinkState
  /** Transport-level id of the paired device, or null while it is away. */
  readonly peerId: string | null

  /**
   * Seals `data` and sends it. Suitable for whole messages; large files are split
   * into slices by the caller so neither side has to hold the whole thing in memory.
   */
  send(channel: Channel, data: Bytes, options?: SendOptions): Promise<void>

  on(channel: Channel, handler: MessageHandler): () => void
  onReceiveProgress(channel: Channel, handler: ProgressHandler): () => void
  onStateChange(handler: StateHandler): () => void

  /** Round-trip time in milliseconds. Rejects when no peer is connected. */
  rtt(): Promise<number>

  close(): void
}
