import type { Bytes } from '../bytes'
import type {
  Channel,
  Link,
  LinkState,
  MessageHandler,
  Meta,
  ProgressHandler,
  StateHandler,
} from '../transport/link'

/**
 * A pair of Links wired to each other in memory.
 *
 * Link is an interface this codebase owns, so standing up a second implementation is
 * not the same as mocking a dependency — the tests that use it still assert on real
 * History behaviour, with only the wire replaced.
 */
export interface FakeLinkPair {
  a: Link
  b: Link
  /** Flips both ends to `connected`, firing their state handlers. */
  connect(): void
  disconnect(): void
}

export function createLinkPair(): FakeLinkPair {
  const ends = [makeEnd('peer-b'), makeEnd('peer-a')] as const
  ends[0].deliverTo = ends[1]
  ends[1].deliverTo = ends[0]

  const setBoth = (state: LinkState) => ends.forEach(end => end.setState(state))

  return {
    a: ends[0].link,
    b: ends[1].link,
    connect: () => setBoth('connected'),
    disconnect: () => setBoth('disconnected'),
  }
}

interface End {
  link: Link
  deliverTo?: End
  receive(channel: Channel, data: Bytes, meta: Meta): void
  setState(state: LinkState): void
}

function makeEnd(peerName: string): End {
  const messageHandlers = new Map<Channel, Set<MessageHandler>>()
  const progressHandlers = new Map<Channel, Set<ProgressHandler>>()
  const stateHandlers = new Set<StateHandler>()
  let state: LinkState = 'connecting'

  const end: End = {
    receive(channel, data, meta) {
      for (const handler of messageHandlers.get(channel) ?? []) handler(data, meta)
    },
    setState(next) {
      if (state === next) return
      state = next
      for (const handler of stateHandlers) handler(next)
    },
    link: {
      get state() {
        return state
      },
      get peerId() {
        return state === 'connected' ? peerName : null
      },

      async send(channel, data, options = {}) {
        if (state !== 'connected') throw new Error('not connected')
        options.onProgress?.(1)
        // Deliver out of band, the way a real channel would.
        await Promise.resolve()
        end.deliverTo?.receive(channel, data, options.metadata ?? {})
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

      rtt: async () => 1,

      close() {
        end.setState('disconnected')
      },
    },
  }

  return end
}
