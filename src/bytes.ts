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

/** Joins byte runs end to end. */
export function concat(...parts: Bytes[]): Bytes {
  const out = alloc(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** Base64, for the small payloads that ride inside JSON handshake messages. */
export function toBase64(bytes: Bytes): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/** Reverses {@link toBase64}. Throws if the input is not valid base64. */
export function fromBase64(text: string): Bytes {
  const binary = atob(text)
  const out = alloc(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}
