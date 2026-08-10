/**
 * A {@link Link} established entirely by scanning QR codes.
 *
 * This is the path for a hotspot with no internet at all: there is no relay to reach,
 * so the two devices exchange session descriptions by showing each other codes. Two
 * scans and they are connected, with no third party involved at any point — which also
 * makes it the most private way to pair.
 *
 * Channels are negotiated with fixed ids so both sides can open them symmetrically,
 * without waiting for `ondatachannel`.
 */
import { alloc, decode, encode, type Bytes } from '../bytes'
import type { Pairing } from '../crypto/pairing'
import { open, seal } from '../crypto/seal'
import { packSession, unpackSession, type SessionRole } from './sdp-codec'
import type {
  Channel,
  Link,
  LinkState,
  MessageHandler,
  Meta,
  ProgressHandler,
  SendOptions,
  StateHandler,
} from './link'

const CHANNELS: Channel[] = ['chat', 'file', 'clip', 'sync']

/** Pause sending once this much is queued, and resume when it drains. */
const BUFFER_HIGH_WATER = 1024 * 1024
const BUFFER_LOW_WATER = 256 * 1024

/** Host candidates only; on one LAN there is nothing for a STUN server to discover. */
const RTC_CONFIG: RTCConfiguration = { iceServers: [] }

const GATHER_TIMEOUT_MS = 4000

export interface QrSession {
  /** The code to show on screen for the other device to scan. */
  code: string
  /**
   * Feeds in the code scanned from the other device and completes the connection.
   *
   * The pairing arrives here rather than at construction because the offering device
   * builds its session description before it has any idea who will scan it.
   */
  accept(peerCode: string, pairing: Pairing): Promise<void>
  link: Link
  cancel(): void
}

/**
 * Starts the offering half. Show `code`, then scan the other device's answer.
 */
export function offerOverQr(): Promise<QrSession> {
  return createSession('offer')
}

/**
 * Starts the answering half. Scan the other device's offer first, then show `code`.
 * `accept` must be called before `code` is read.
 */
export function answerOverQr(): Promise<QrSession> {
  return createSession('answer')
}

async function createSession(role: SessionRole): Promise<QrSession> {
  const connection = new RTCPeerConnection(RTC_CONFIG)
  const wire = createWire(connection)

  if (role === 'offer') {
    await connection.setLocalDescription(await connection.createOffer())
    await gathered(connection)

    return {
      code: packSession(connection.localDescription!.sdp, 'offer'),
      accept: async (peerCode, pairing) => {
        const { sdp, role: peerRole } = unpackSession(peerCode)
        if (peerRole !== 'answer') throw new Error('That code is an offer, not an answer.')
        wire.bind(pairing)
        await connection.setRemoteDescription({ type: 'answer', sdp })
      },
      link: wire.link,
      cancel: wire.close,
    }
  }

  // The answering side cannot produce its code until it has seen the offer, so `code`
  // is filled in by `accept` and read afterwards.
  let code = ''

  const session: QrSession = {
    get code() {
      return code
    },
    accept: async (peerCode, pairing) => {
      const { sdp, role: peerRole } = unpackSession(peerCode)
      if (peerRole !== 'offer') throw new Error('That code is an answer, not an offer.')

      wire.bind(pairing)
      await connection.setRemoteDescription({ type: 'offer', sdp })
      await connection.setLocalDescription(await connection.createAnswer())
      await gathered(connection)
      code = packSession(connection.localDescription!.sdp, 'answer')
    },
    link: wire.link,
    cancel: wire.close,
  }

  return session
}

/** Resolves once ICE gathering finishes, or after a timeout with whatever was found. */
function gathered(connection: RTCPeerConnection): Promise<void> {
  if (connection.iceGatheringState === 'complete') return Promise.resolve()

  return new Promise(resolve => {
    const done = () => {
      clearTimeout(timer)
      connection.removeEventListener('icegatheringstatechange', check)
      resolve()
    }
    const check = () => {
      if (connection.iceGatheringState === 'complete') done()
    }

    // Waiting forever for a candidate that will never arrive would strand the pairing;
    // whatever has been gathered by now is enough on a local network.
    const timer = setTimeout(done, GATHER_TIMEOUT_MS)
    connection.addEventListener('icegatheringstatechange', check)
  })
}

function createWire(connection: RTCPeerConnection) {
  /** Set once the peer's identity is known; nothing may be sent or read before then. */
  let pairing: Pairing | null = null
  const contentKey = () => {
    if (!pairing) throw new Error('this connection has no verified pairing yet')
    return pairing.contentKey
  }

  const messageHandlers = new Map<Channel, Set<MessageHandler>>()
  const progressHandlers = new Map<Channel, Set<ProgressHandler>>()
  const stateHandlers = new Set<StateHandler>()

  let state: LinkState = 'connecting'

  const setState = (next: LinkState) => {
    if (state === next) return
    state = next
    for (const handler of stateHandlers) handler(next)
  }

  const channels = new Map<Channel, RTCDataChannel>()
  CHANNELS.forEach((name, id) => {
    // Negotiated channels need no handshake of their own: both sides open id `n` and
    // they are simply connected.
    const channel = connection.createDataChannel(name, { negotiated: true, id })
    channel.binaryType = 'arraybuffer'
    channel.bufferedAmountLowThreshold = BUFFER_LOW_WATER

    channel.onopen = () => {
      if ([...channels.values()].every(open => open.readyState === 'open'))
        setState('connected')
    }
    channel.onclose = () => setState('disconnected')
    channel.onmessage = event => void deliver(name, event.data as ArrayBuffer)

    channels.set(name, channel)
  })

  connection.addEventListener('connectionstatechange', () => {
    if (['failed', 'closed', 'disconnected'].includes(connection.connectionState)) {
      setState('disconnected')
    }
  })

  async function deliver(channel: Channel, raw: ArrayBuffer) {
    const handlers = messageHandlers.get(channel)
    if (!handlers?.size) return

    try {
      const { meta, payload } = unframe(new Uint8Array(raw) as Bytes)
      const plaintext = await open(contentKey(), payload)
      for (const handler of handlers) handler(plaintext, meta)
    } catch {
      console.warn(`tether: dropped an unreadable ${channel} message`)
    }
  }

  const close = () => {
    for (const channel of channels.values()) channel.close()
    connection.close()
    setState('disconnected')
  }

  const link: Link = {
    get state() {
      return state
    },
    get peerId() {
      return state === 'connected' ? 'qr-peer' : null
    },

    async send(channel, data, { metadata, onProgress }: SendOptions = {}) {
      const wire = channels.get(channel)
      if (!wire || wire.readyState !== 'open') {
        throw new Error('cannot send: the other device is not connected')
      }

      await drained(wire)
      wire.send(frame(metadata ?? {}, await seal(contentKey(), data)))
      onProgress?.(1)
    },

    on(channel, handler) {
      const handlers = messageHandlers.get(channel) ?? new Set()
      handlers.add(handler)
      messageHandlers.set(channel, handlers)
      return () => handlers.delete(handler)
    },

    onReceiveProgress(channel, handler) {
      const handlers = progressHandlers.get(channel) ?? new Set()
      handlers.add(handler)
      progressHandlers.set(channel, handlers)
      return () => handlers.delete(handler)
    },

    onStateChange(handler) {
      stateHandlers.add(handler)
      return () => stateHandlers.delete(handler)
    },

    async rtt() {
      const stats = await connection.getStats()
      for (const report of stats.values()) {
        if (report.type === 'candidate-pair' && report.state === 'succeeded') {
          return (report.currentRoundTripTime ?? 0) * 1000
        }
      }
      return 0
    },

    close,
  }

  return {
    link,
    close,
    bind: (agreed: Pairing) => {
      pairing = agreed
    },
  }
}

/** `[metaLength: uint16][metaJson][sealed payload]` */
function frame(meta: Meta, payload: Bytes): ArrayBuffer {
  const metaBytes = encode(JSON.stringify(meta))
  const out = alloc(2 + metaBytes.length + payload.length)

  new DataView(out.buffer).setUint16(0, metaBytes.length)
  out.set(metaBytes, 2)
  out.set(payload, 2 + metaBytes.length)
  return out.buffer
}

function unframe(raw: Bytes): { meta: Meta; payload: Bytes } {
  if (raw.length < 2) throw new Error('frame is too short')

  const metaLength = new DataView(raw.buffer, raw.byteOffset).getUint16(0)
  if (raw.length < 2 + metaLength) throw new Error('frame is truncated')

  return {
    meta: JSON.parse(decode(raw.slice(2, 2 + metaLength) as Bytes)) as Meta,
    payload: raw.slice(2 + metaLength) as Bytes,
  }
}

/** Waits for the send buffer to drain, so a big transfer cannot exhaust memory. */
function drained(channel: RTCDataChannel): Promise<void> {
  if (channel.bufferedAmount < BUFFER_HIGH_WATER) return Promise.resolve()

  return new Promise(resolve => {
    const onLow = () => {
      channel.removeEventListener('bufferedamountlow', onLow)
      resolve()
    }
    channel.addEventListener('bufferedamountlow', onLow)
  })
}
