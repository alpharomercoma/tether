/**
 * Moving a file across a {@link Link}.
 *
 * The file is read as a stream, packed according to the chosen mode, cut into slices,
 * and sent one at a time — each send is awaited, so the data channel provides the
 * backpressure and neither device ever holds the whole file. The receiver writes each
 * slice straight to its sink.
 *
 * Slices arrive in order because the underlying channel is reliable and ordered, so
 * there is no need to number and re-sort them.
 */
import type { Bytes } from '../bytes'
import type { Channel, Link, Meta } from '../transport/link'
import { packStream, unpackStream, type SendMode } from './compress'
import type { Sink } from './sink'

const CHANNEL: Channel = 'file'

/**
 * 128 KiB.
 *
 * A raw data channel caps a single message at 256 KiB, and a slice carries sealing and
 * framing overhead on top of its payload — so 256 KiB slices would be rejected outright
 * on the direct QR path, where nothing chunks them for us. Halving it leaves ample room
 * and still keeps per-slice overhead negligible.
 */
const SLICE_BYTES = 128 * 1024

type Frame =
  | {
      t: 'begin'
      id: string
      name: string
      mimeType: string
      size: number
      mode: SendMode
      /** Receiver must keep this one out of disk storage entirely. */
      ephemeral?: boolean
    }
  | { t: 'slice'; id: string }
  | { t: 'end'; id: string }

export interface OutgoingFile {
  stream: ReadableStream<Uint8Array>
  /** Original size in bytes, before packing. Used for progress and display. */
  size: number
  name: string
  mimeType: string
  mode: SendMode
  /** Ask the far end to hold this in memory rather than write it to storage. */
  ephemeral?: boolean
  /**
   * Identifies the transfer on both sides. Callers pass the id of the message that
   * describes the file, so the receiver can match bytes to message exactly instead of
   * guessing by filename — which two files of the same name defeat.
   */
  transferId?: string
}

/**
 * The largest file that may be sent unsaved.
 *
 * An unsaved file cannot stream to disk — the whole point is that it never lands there —
 * so the receiver holds it in memory. Past this size that is a way to crash a phone, so
 * the option is withheld rather than offered and then failing.
 */
export const EPHEMERAL_FILE_LIMIT = 128 * 1024 * 1024

export interface ReceivedFile {
  id: string
  name: string
  mimeType: string
  blob: Blob
  /** Set when the file was written somewhere it can be re-opened after a reload. */
  storedName?: string
  /** True when it was never written to storage and lives only in this session. */
  ephemeral?: boolean
}

export interface ReceiveOptions {
  createSink(file: {
    name: string
    mimeType: string
    /** When true the sink must not write to disk. */
    ephemeral: boolean
  }): Promise<Sink>
  onComplete(file: ReceivedFile): void
  onProgress?(fraction: number, file: { id: string; name: string; size: number }): void
  onError?(error: Error, file: { id: string; name: string }): void
}

const EMPTY = new Uint8Array(new ArrayBuffer(0)) as Bytes

/** Sends one file, resolving when the last slice has gone out. */
export async function sendFile(
  link: Link,
  file: OutgoingFile,
  onProgress?: (fraction: number) => void,
): Promise<void> {
  if (link.state !== 'connected') {
    throw new Error('cannot send: the other device is not connected')
  }

  const id = file.transferId ?? crypto.randomUUID()
  const meta = (frame: Frame): Meta => frame as unknown as Meta

  await link.send(CHANNEL, EMPTY, {
    metadata: meta({
      t: 'begin',
      id,
      name: file.name,
      mimeType: file.mimeType,
      size: file.size,
      mode: file.mode,
      ephemeral: file.ephemeral ?? false,
    }),
  })

  // Progress tracks bytes read from the source, not bytes on the wire: with
  // compression the packed length is not known until the end, and a bar measured
  // against an unknown total cannot be honest.
  let sourceRead = 0
  const counted = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      sourceRead += chunk.length
      onProgress?.(file.size ? Math.min(sourceRead / file.size, 1) : 1)
      controller.enqueue(chunk)
    },
  })

  const packed = packStream(file.stream.pipeThrough(counted), file.mode)

  for await (const slice of slices(packed, SLICE_BYTES)) {
    await link.send(CHANNEL, slice, { metadata: meta({ t: 'slice', id }) })
  }

  await link.send(CHANNEL, EMPTY, { metadata: meta({ t: 'end', id }) })
  onProgress?.(1)
}

/** Listens for incoming files. Returns a function that stops listening. */
export function receiveFiles(link: Link, options: ReceiveOptions): () => void {
  interface InFlight {
    frame: Extract<Frame, { t: 'begin' }>
    sink: Sink
    /** Slices are written here and emerge unpacked at the other end. */
    writer: WritableStreamDefaultWriter<Uint8Array>
    /** Resolves when everything written has been drained into the sink. */
    drained: Promise<void>
  }

  const inFlight = new Map<string, InFlight>()
  /** Serialises the async work per transfer so slices are written in arrival order. */
  let queue: Promise<unknown> = Promise.resolve()
  const enqueue = (work: () => Promise<void>) => {
    queue = queue.then(work).catch(error => console.warn('tether: transfer failed', error))
  }

  const abortAll = () => {
    for (const [, transfer] of inFlight) {
      void transfer.writer.abort().catch(() => {})
      void transfer.sink.abort()
    }
    inFlight.clear()
  }

  const offMessage = link.on(CHANNEL, (data, meta) => {
    const frame = meta as unknown as Frame
    if (!frame?.t || !frame.id) return

    enqueue(async () => {
      if (frame.t === 'begin') {
        const sink = await options.createSink({
          name: frame.name,
          mimeType: frame.mimeType,
          ephemeral: frame.ephemeral ?? false,
        })

        // Slices go in one end and land in the sink as they arrive, unpacked on the
        // way. Nothing accumulates: this is what keeps a file bigger than memory from
        // taking the tab down on the phone.
        const relay = new TransformStream<Uint8Array, Uint8Array>()
        const unpacked = unpackStream(relay.readable, frame.mode)

        let written = 0
        const drained = (async () => {
          const reader = unpacked.getReader()
          for (;;) {
            const { done, value } = await reader.read()
            if (done) return
            await sink.write(value as Bytes)
            written += value.length
            options.onProgress?.(frame.size ? Math.min(written / frame.size, 1) : 1, {
              id: frame.id,
              name: frame.name,
              size: frame.size,
            })
          }
        })()

        inFlight.set(frame.id, { frame, sink, writer: relay.writable.getWriter(), drained })
        options.onProgress?.(0, { id: frame.id, name: frame.name, size: frame.size })
        return
      }

      const transfer = inFlight.get(frame.id)
      if (!transfer) return

      if (frame.t === 'slice') {
        await transfer.writer.write(data)
        return
      }

      inFlight.delete(frame.id)
      try {
        await transfer.writer.close()
        await transfer.drained

        options.onProgress?.(1, {
          id: frame.id,
          name: transfer.frame.name,
          size: transfer.frame.size,
        })
        options.onComplete({
          id: frame.id,
          name: transfer.frame.name,
          mimeType: transfer.frame.mimeType,
          blob: await transfer.sink.finish(),
          storedName: transfer.sink.storedName,
          ephemeral: transfer.frame.ephemeral ?? false,
        })
      } catch (error) {
        await transfer.sink.abort()
        options.onError?.(error as Error, { id: frame.id, name: transfer.frame.name })
      }
    })
  })

  // A link that drops mid-transfer leaves a partial file that must not be presented as
  // if it were whole.
  const offState = link.onStateChange(state => {
    if (state !== 'connected') abortAll()
  })

  return () => {
    offMessage()
    offState()
    abortAll()
  }
}

/** Cuts a byte stream into slices of at most `size`, without buffering the whole. */
async function* slices(stream: ReadableStream<Uint8Array>, size: number) {
  const reader = stream.getReader()
  let pending = new Uint8Array(new ArrayBuffer(0))

  for (;;) {
    const { done, value } = await reader.read()

    if (value?.length) {
      const merged = new Uint8Array(new ArrayBuffer(pending.length + value.length))
      merged.set(pending)
      merged.set(value, pending.length)
      pending = merged

      let offset = 0
      while (pending.length - offset >= size) {
        yield pending.slice(offset, offset + size) as Bytes
        offset += size
      }
      pending = pending.slice(offset)
    }

    if (done) break
  }

  if (pending.length) yield pending as Bytes
}
