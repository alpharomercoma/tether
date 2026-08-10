/**
 * How a file is prepared for the wire.
 *
 * Three modes, and the UI is explicit about which one alters your file:
 *
 * - `raw` — the bytes as they are. The default, and always offered.
 * - `lossless` — gzip. Smaller on the wire, identical on arrival.
 * - `lossy` — re-encoded at reduced quality. Only for images, and the only mode that
 *   changes what the other device receives.
 *
 * Everything works as a stream, so a file larger than available memory is never held
 * whole on either side.
 */

export type SendMode = 'raw' | 'lossless' | 'lossy'

/**
 * Formats that are already compressed. Gzipping these burns CPU on both devices to
 * save approximately nothing, so the mode is not offered for them.
 */
const ALREADY_COMPRESSED = [
  /^image\/(jpeg|webp|avif|heic|heif|gif)$/,
  /^video\//,
  /^audio\//,
  /^application\/(zip|gzip|x-7z-compressed|x-rar-compressed|x-bzip2?|x-xz|pdf)$/,
  /\+zip$/,
]

/** Images the browser can reliably re-encode through a canvas. */
const RE_ENCODABLE = /^image\/(png|jpeg|webp|bmp|gif|avif)$/

/** The modes worth offering for a file of this type, best default first. */
export function chooseMode(mimeType: string): SendMode[] {
  const modes: SendMode[] = ['raw']

  if (!ALREADY_COMPRESSED.some(pattern => pattern.test(mimeType))) modes.push('lossless')
  if (RE_ENCODABLE.test(mimeType)) modes.push('lossy')

  return modes
}

/**
 * The DOM types declare these transforms as accepting `BufferSource` but emitting
 * `Uint8Array`, which no `ReadableWritablePair` can satisfy. The runtime behaviour is
 * byte-in, byte-out, so the pair is asserted once here rather than at each call site.
 */
type ByteTransform = ReadableWritablePair<Uint8Array, Uint8Array>

/** Applies the mode on the way out. `lossy` is handled before this, on the whole image. */
export function packStream(
  stream: ReadableStream<Uint8Array>,
  mode: SendMode,
): ReadableStream<Uint8Array> {
  if (mode !== 'lossless') return stream
  return stream.pipeThrough(new CompressionStream('gzip') as unknown as ByteTransform)
}

/** Reverses {@link packStream} as the bytes arrive, so nothing is buffered whole. */
export function unpackStream(
  stream: ReadableStream<Uint8Array>,
  mode: SendMode,
): ReadableStream<Uint8Array> {
  if (mode !== 'lossless') return stream
  return stream.pipeThrough(new DecompressionStream('gzip') as unknown as ByteTransform)
}

export interface ReencodeOptions {
  /** 0 to 1. Lower means smaller and visibly softer. */
  quality: number
  /** Longest edge in pixels; larger images are scaled down to fit. */
  maxEdge?: number
}

/**
 * Re-encodes an image to WebP at reduced quality. This is the one path that changes
 * the file, so it is only ever reached when the sender explicitly picks `lossy`.
 *
 * Falls back to the original when the browser cannot decode the image, rather than
 * sending something broken.
 */
export async function reencodeImage(
  file: Blob,
  { quality, maxEdge = 2048 }: ReencodeOptions,
) {
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height))
    const canvas = new OffscreenCanvas(
      Math.round(bitmap.width * scale),
      Math.round(bitmap.height * scale),
    )

    const context = canvas.getContext('2d')
    if (!context) throw new Error('no 2d context')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()

    const encoded = await canvas.convertToBlob({ type: 'image/webp', quality })
    // Re-encoding can grow a file that was already efficiently stored. Keep whichever
    // is actually smaller so "lossy" never means "bigger and worse".
    return encoded.size < file.size ? encoded : file
  } catch {
    return file
  }
}
