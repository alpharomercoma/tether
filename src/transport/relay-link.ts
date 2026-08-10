/**
 * A {@link Link} that finds the peer through a public signalling relay.
 *
 * Only the encrypted handshake crosses the relay; once the peers agree, data goes
 * directly between them. On one LAN that means host-to-host at local speed with
 * nothing in the middle.
 */
import {
  joinRoom,
  type ActionProgressContext,
  type JsonValue,
  type MessageAction,
  type MessageContext,
} from 'trystero'
import type { Bytes } from '../bytes'
import type { Pairing } from '../crypto/pairing'
import { open, seal } from '../crypto/seal'
import { provePairing } from './handshake'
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

const APP_ID = 'io.github.alpharomercoma.tether'

const CHANNELS: Channel[] = ['chat', 'file', 'clip', 'sync']

/** Connect to several relays at once so one going down does not strand the pairing. */
const RELAY_REDUNDANCY = 4

/**
 * Liveness settings.
 *
 * WebRTC alone takes upwards of twelve seconds to admit a peer has gone — long enough
 * for the app to keep claiming a device is reachable well after its browser was closed.
 * Since honest presence is the point, the link watches the underlying peer connection
 * directly and also pings, so a device that goes away is noticed in a few seconds.
 */
const HEARTBEAT_MS = 2000
const PING_TIMEOUT_MS = 2000
const MISSED_BEATS_BEFORE_DOWN = 2

/**
 * A saturated channel delays ping replies well past their timeout, so a large transfer
 * used to look exactly like a dead peer and tore down its own connection partway
 * through. Traffic in either direction is itself proof the peer is there, so recent
 * activity vetoes the heartbeat's verdict.
 */
const ACTIVITY_GRACE_MS = 5000

const DEAD_CONNECTION_STATES: RTCPeerConnectionState[] = [
  'disconnected',
  'failed',
  'closed',
]

type Action = MessageAction<Bytes>

/** Trystero's metadata is any JSON value; the app only ever sends objects. */
function toMeta(metadata: JsonValue | undefined): Meta {
  return typeof metadata === 'object' && metadata !== null && !Array.isArray(metadata)
    ? metadata
    : {}
}

export interface RelayLinkOptions {
  /** Overrides the relay list. Mainly useful for tests and for local relays. */
  relayUrls?: string[]
}

export function createRelayLink(pairing: Pairing, options: RelayLinkOptions = {}): Link {
  const messageHandlers = new Map<Channel, Set<MessageHandler>>()
  const progressHandlers = new Map<Channel, Set<ProgressHandler>>()
  const stateHandlers = new Set<StateHandler>()

  let state: LinkState = 'connecting'
  let peerId: string | null = null

  const setState = (next: LinkState) => {
    if (state === next) return
    state = next
    for (const handler of stateHandlers) handler(next)
  }

  const room = joinRoom(
    {
      appId: APP_ID,
      // Encrypts the session description in transit, so the relay carrying our
      // handshake can neither read it nor swap itself into the middle of it.
      password: pairing.relayPassword,
      relayConfig: options.relayUrls
        ? { urls: options.relayUrls }
        : { redundancy: RELAY_REDUNDANCY },
    },
    pairing.roomId,
    {
      // Runs before the peer becomes active. A device that cannot prove it holds the
      // pairing key is denied here and never reaches the rest of the app.
      onPeerHandshake: (_peerId, send, receive, isInitiator) =>
        provePairing(pairing.contentKey, isInitiator, send, receive),
    },
  )

  const actions = new Map<Channel, Action>()
  for (const channel of CHANNELS) {
    const action: Action = room.makeAction<Bytes>(channel)

    action.onMessage = (data: Bytes, context: MessageContext) => {
      noteActivity()
      void deliver(channel, data, toMeta(context.metadata))
    }
    action.onReceiveProgress = (fraction: number, context: ActionProgressContext) => {
      for (const handler of progressHandlers.get(channel) ?? []) {
        handler(fraction, toMeta(context.metadata))
      }
    }

    actions.set(channel, action)
  }

  async function deliver(channel: Channel, data: unknown, meta: Meta) {
    const handlers = messageHandlers.get(channel)
    if (!handlers?.size) return

    let plaintext: Bytes
    try {
      plaintext = await open(pairing.contentKey, toBytes(data))
    } catch {
      // The peer proved the pairing during handshake, so a payload that will not open
      // means corruption or a bug rather than an intruder. Dropping it is right either
      // way — surfacing unauthenticated bytes to the app would be worse.
      console.warn(`tether: dropped an unreadable ${channel} message`)
      return
    }

    for (const handler of handlers) handler(plaintext, meta)
  }

  let heartbeat: ReturnType<typeof setInterval> | undefined
  let missedBeats = 0
  let lastRtt: number | null = null
  let lastActivityAt = 0

  const noteActivity = () => {
    lastActivityAt = Date.now()
    missedBeats = 0
  }

  const recentlyActive = () => Date.now() - lastActivityAt < ACTIVITY_GRACE_MS

  const markDown = () => {
    if (!peerId) return
    peerId = null
    lastRtt = null
    stopHeartbeat()
    setState('disconnected')
  }

  function stopHeartbeat() {
    clearInterval(heartbeat)
    heartbeat = undefined
  }

  function startHeartbeat(target: string) {
    stopHeartbeat()
    missedBeats = 0

    // The peer connection itself reports trouble sooner than a ping round trip can,
    // so watch it directly and keep the ping as the backstop.
    const connection = room.getPeers()[target]
    if (connection) {
      connection.addEventListener('connectionstatechange', () => {
        // 'disconnected' is often transient under load and recovers on its own;
        // 'failed' and 'closed' are terminal.
        const dead = DEAD_CONNECTION_STATES.includes(connection.connectionState)
        if (dead && !(connection.connectionState === 'disconnected' && recentlyActive())) {
          markDown()
        }
      })
    }

    heartbeat = setInterval(() => {
      void (async () => {
        if (peerId !== target) return

        try {
          lastRtt = await withTimeout(room.ping(target), PING_TIMEOUT_MS)
          noteActivity()
        } catch {
          // Under a heavy transfer the reply simply queues behind the data. Traffic
          // is proof enough that the peer is alive.
          if (recentlyActive()) return
          missedBeats += 1
          if (missedBeats >= MISSED_BEATS_BEFORE_DOWN) markDown()
        }
      })()
    }, HEARTBEAT_MS)
  }

  room.onPeerJoin = joined => {
    peerId = joined
    noteActivity()
    setState('connected')
    startHeartbeat(joined)
  }

  room.onPeerLeave = left => {
    if (left !== peerId) return
    markDown()
  }

  return {
    get state() {
      return state
    },
    get peerId() {
      return peerId
    },

    async send(channel, data, { metadata, onProgress, signal }: SendOptions = {}) {
      if (!peerId) throw new Error('cannot send: the paired device is not connected')

      const action = actions.get(channel)
      if (!action) throw new Error(`unknown channel: ${channel}`)

      noteActivity()
      await action.send(await seal(pairing.contentKey, data), {
        target: peerId,
        metadata,
        onProgress: onProgress && ((fraction: number) => onProgress(fraction)),
        signal,
      })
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
      if (!peerId) throw new Error('no peer connected')
      // The heartbeat is already measuring; reuse its reading rather than adding
      // traffic every time the UI wants to show a number.
      return lastRtt ?? withTimeout(room.ping(peerId), PING_TIMEOUT_MS)
    },

    close() {
      stopHeartbeat()
      room.leave()
      peerId = null
      setState('disconnected')
    },
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), ms)
  })
  return Promise.race([promise, expiry]).finally(() => clearTimeout(timer))
}

/** Trystero hands back whatever shape was sent; normalise it to our byte type. */
function toBytes(data: unknown): Bytes {
  if (data instanceof Uint8Array) {
    return data.buffer instanceof ArrayBuffer
      ? (data as Bytes)
      : (new Uint8Array(data) as Bytes)
  }
  if (data instanceof ArrayBuffer) return new Uint8Array(data)
  throw new Error('expected binary payload')
}
