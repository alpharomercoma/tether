import { describe, expect, test, vi } from 'vitest'
import { receiveFiles, sendFile, type ReceivedFile } from './transfer'
import { createMemorySink } from './sink'
import { createLinkPair } from '../test/fake-link'
import type { SendMode } from './compress'

/** getRandomValues refuses more than 64 KiB at a time, so fill in passes. */
function randomBytes(length: number): Uint8Array {
  const out = new Uint8Array(length)
  for (let offset = 0; offset < length; offset += 65_536) {
    crypto.getRandomValues(out.subarray(offset, Math.min(offset + 65_536, length)))
  }
  return out
}

/**
 * Waits for a condition instead of sleeping a fixed span. A fixed delay raced the
 * delivery whenever the whole suite ran at once and the machine was busy.
 */
async function until(done: () => boolean, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs
  while (!done()) {
    if (Date.now() > deadline) throw new Error('timed out waiting for the transfer')
    await new Promise(resolve => setTimeout(resolve, 5))
  }
}

function streamOf(bytes: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })
}

async function bytesOf(file: ReceivedFile): Promise<Uint8Array> {
  return new Uint8Array(await file.blob.arrayBuffer())
}

/** Sends `bytes` from one end of a wired pair and returns what arrived at the other. */
async function transfer(
  bytes: Uint8Array,
  mode: SendMode = 'raw',
  options: { name?: string; mimeType?: string } = {},
) {
  const link = createLinkPair()
  const arrived: ReceivedFile[] = []
  const progress: number[] = []

  receiveFiles(link.b, {
    createSink: async () => createMemorySink(),
    onComplete: file => arrived.push(file),
    onProgress: fraction => progress.push(fraction),
  })
  link.connect()

  await sendFile(link.a, {
    stream: streamOf(bytes),
    size: bytes.length,
    name: options.name ?? 'notes.txt',
    mimeType: options.mimeType ?? 'text/plain',
    mode,
  })

  await until(() => arrived.length > 0)
  return { arrived, progress }
}

describe('sendFile and receiveFiles', () => {
  test('a small file arrives with its bytes and name intact', async () => {
    const original = new TextEncoder().encode('the quick brown fox')

    const { arrived } = await transfer(original, 'raw', { name: 'fox.txt' })

    expect(arrived).toHaveLength(1)
    expect(arrived[0].name).toBe('fox.txt')
    expect(arrived[0].mimeType).toBe('text/plain')
    expect(Array.from(await bytesOf(arrived[0]))).toEqual(Array.from(original))
  })

  test('a file larger than one chunk is reassembled in order', async () => {
    // Deliberately not a multiple of the chunk size, so the last chunk is short.
    const original = randomBytes(700_000 + 13)

    const { arrived } = await transfer(original)

    expect(await bytesOf(arrived[0])).toEqual(original)
  })

  test('a compressed file is byte-identical once unpacked', async () => {
    const original = new TextEncoder().encode('repeat me. '.repeat(20_000))

    const { arrived } = await transfer(original, 'lossless')

    expect(Array.from(await bytesOf(arrived[0]))).toEqual(Array.from(original))
  })

  test('an empty file still arrives', async () => {
    const { arrived } = await transfer(new Uint8Array(0), 'raw', { name: 'empty.txt' })

    expect(arrived).toHaveLength(1)
    expect(arrived[0].blob.size).toBe(0)
  })

  test('progress runs from partial to complete', async () => {
    const { progress } = await transfer(randomBytes(600_000))

    expect(progress[0]).toBe(0)
    expect(progress.at(-1)).toBe(1)
    // Intermediate readings, not just a jump from nothing to done.
    expect(progress.some(fraction => fraction > 0 && fraction < 1)).toBe(true)
    // Never goes backwards — a bar that jumps around reads as broken.
    expect([...progress].sort((a, b) => a - b)).toEqual(progress)
  })

  test('two files sent back to back do not bleed into each other', async () => {
    const link = createLinkPair()
    const arrived: ReceivedFile[] = []

    receiveFiles(link.b, {
      createSink: async () => createMemorySink(),
      onComplete: file => arrived.push(file),
    })
    link.connect()

    const first = new TextEncoder().encode('first file')
    const second = new TextEncoder().encode('second file, different length')

    await sendFile(link.a, {
      stream: streamOf(first),
      size: first.length,
      name: 'a.txt',
      mimeType: 'text/plain',
      mode: 'raw',
    })
    await sendFile(link.a, {
      stream: streamOf(second),
      size: second.length,
      name: 'b.txt',
      mimeType: 'text/plain',
      mode: 'raw',
    })
    await until(() => arrived.length === 2)

    expect(arrived.map(f => f.name)).toEqual(['a.txt', 'b.txt'])
    expect(new TextDecoder().decode(await bytesOf(arrived[0]))).toBe('first file')
    expect(new TextDecoder().decode(await bytesOf(arrived[1]))).toBe(
      'second file, different length',
    )
  })

  test('an unsaved file never reaches the disk-backed sink', async () => {
    const link = createLinkPair()
    const arrived: ReceivedFile[] = []
    const sinkChoices: boolean[] = []

    receiveFiles(link.b, {
      createSink: async file => {
        // The receiver decides where bytes land, so it has to learn "do not save" from
        // the frame before the first slice arrives — too late once they are on disk.
        sinkChoices.push(file.ephemeral)
        return createMemorySink()
      },
      onComplete: file => arrived.push(file),
    })
    link.connect()

    const bytes = new TextEncoder().encode('hunter2')
    await sendFile(link.a, {
      stream: streamOf(bytes),
      size: bytes.length,
      name: 'secret.txt',
      mimeType: 'text/plain',
      mode: 'raw',
      ephemeral: true,
    })
    await until(() => arrived.length > 0)

    expect(sinkChoices).toEqual([true])
    expect(arrived[0].ephemeral).toBe(true)
    expect(arrived[0].storedName).toBeUndefined()
    expect(Array.from(await bytesOf(arrived[0]))).toEqual(Array.from(bytes))
  })

  test('an ordinary file is still marked as one to save', async () => {
    const { arrived } = await transfer(new TextEncoder().encode('keep me'))

    expect(arrived[0].ephemeral).toBe(false)
  })

  test('refuses to send when the link is down', async () => {
    const link = createLinkPair()
    const bytes = new TextEncoder().encode('nowhere to go')

    await expect(
      sendFile(link.a, {
        stream: streamOf(bytes),
        size: bytes.length,
        name: 'x.txt',
        mimeType: 'text/plain',
        mode: 'raw',
      }),
    ).rejects.toThrow()
  })

  test('a transfer interrupted midway is abandoned, not presented as whole', async () => {
    const link = createLinkPair()
    const arrived: ReceivedFile[] = []
    const aborted = vi.fn(async () => {})

    // A sink that stalls after its first write, so the transfer is reliably still in
    // flight when the link drops. An in-memory wire is otherwise too fast to catch.
    let writes = 0
    const stall = new Promise<void>(() => {})

    receiveFiles(link.b, {
      createSink: async () => ({
        ...createMemorySink(),
        write: async () => {
          if (writes++ > 0) await stall
        },
        abort: aborted,
      }),
      onComplete: file => arrived.push(file),
    })
    link.connect()

    const bytes = randomBytes(600_000)
    void sendFile(link.a, {
      stream: streamOf(bytes),
      size: bytes.length,
      name: 'half.bin',
      mimeType: 'application/octet-stream',
      mode: 'raw',
    }).catch(() => {})

    await new Promise(resolve => setTimeout(resolve, 30))
    link.disconnect()
    await new Promise(resolve => setTimeout(resolve, 30))

    expect(arrived).toHaveLength(0)
    expect(aborted).toHaveBeenCalled()
  })
})
