/**
 * Binary data that is safe to hand to WebCrypto and to a data channel.
 *
 * A plain `Uint8Array` may be backed by a `SharedArrayBuffer`, which both WebCrypto and
 * `RTCDataChannel.send` reject. Pinning the buffer type here makes that a compile error
 * at the boundary instead of a runtime one in the middle of a transfer.
 */
export type Bytes = Uint8Array<ArrayBuffer>

const encoder = new TextEncoder()
const decoder = new TextDecoder()

/** Allocates a zeroed buffer of `length` bytes. */
export function alloc(length: number): Bytes {
  return new Uint8Array(new ArrayBuffer(length))
}

/** Renders bytes as lowercase hex. */
export function toHex(bytes: Bytes): string {
  return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
}

/** Encodes text as UTF-8. */
export function encode(text: string): Bytes {
  return encoder.encode(text) as Bytes
}

/** Decodes UTF-8 bytes back to text. */
export function decode(bytes: Bytes): string {
  return decoder.decode(bytes)
}
