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

  room.onPeerJoin = joined => {
    peerId = joined
    setState('connected')
  }

  room.onPeerLeave = left => {
    if (left !== peerId) return
    peerId = null
    setState('disconnected')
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

    rtt() {
      if (!peerId) return Promise.reject(new Error('no peer connected'))
      return room.ping(peerId)
    },

    close() {
      room.leave()
      peerId = null
      setState('disconnected')
    },
  }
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
