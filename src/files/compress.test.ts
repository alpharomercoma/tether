import { describe, expect, test } from 'vitest'
import { chooseMode, packStream, unpackStream, type SendMode } from './compress'

const encoder = new TextEncoder()

async function collect(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = []
  const reader = stream.getReader()

  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
  }

  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

/** Built by hand rather than from a Blob: jsdom's Blob has no `stream()`. */
function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      // Emit in a couple of pieces so the transform has to handle chunk boundaries.
      const middle = Math.floor(bytes.length / 2)
      if (middle) controller.enqueue(bytes.subarray(0, middle))
      if (bytes.length - middle) controller.enqueue(bytes.subarray(middle))
      controller.close()
    },
  })
}

async function roundTrip(bytes: Uint8Array, mode: SendMode) {
  return collect(unpackStream(packStream(streamOf(bytes), mode), mode))
}

describe('packStream', () => {
  test('raw delivers the original bytes untouched', async () => {
    const original = encoder.encode('exactly these bytes')

    expect(Array.from(await roundTrip(original, 'raw'))).toEqual(Array.from(original))
  })

  test('lossless returns the file bit for bit', async () => {
    // The promise the UI makes about this mode: smaller on the wire, identical on
    // arrival. A single flipped byte here would make that a lie.
    const original = encoder.encode('the same line over and over. '.repeat(500))

    expect(Array.from(await roundTrip(original, 'lossless'))).toEqual(Array.from(original))
  })

  test('lossless actually shrinks compressible data', async () => {
    const original = encoder.encode('a'.repeat(10_000))

    const packed = await collect(packStream(streamOf(original), 'lossless'))

    expect(packed.length).toBeLessThan(original.length / 4)
  })

  test('survives binary data with no text structure', async () => {
    const original = crypto.getRandomValues(new Uint8Array(4096))

    expect(Array.from(await roundTrip(original, 'lossless'))).toEqual(Array.from(original))
  })

  test('handles an empty file', async () => {
    expect(Array.from(await roundTrip(new Uint8Array(0), 'lossless'))).toEqual([])
  })
})

describe('chooseMode', () => {
  test('offers lossy only for images', () => {
    expect(chooseMode('image/png').includes('lossy')).toBe(true)
    expect(chooseMode('application/pdf').includes('lossy')).toBe(false)
  })

  test('does not offer to compress what is already compressed', () => {
    // Gzipping a JPEG or a zip costs CPU and saves nothing.
    expect(chooseMode('image/jpeg').includes('lossless')).toBe(false)
    expect(chooseMode('application/zip').includes('lossless')).toBe(false)
    expect(chooseMode('video/mp4').includes('lossless')).toBe(false)
  })

  test('offers lossless for text and uncompressed formats', () => {
    expect(chooseMode('text/plain').includes('lossless')).toBe(true)
    expect(chooseMode('application/json').includes('lossless')).toBe(true)
    expect(chooseMode('image/bmp').includes('lossless')).toBe(true)
  })

  test('always offers raw, first', () => {
    for (const type of ['text/plain', 'image/png', 'application/zip', '']) {
      expect(chooseMode(type)[0]).toBe('raw')
    }
  })
})
