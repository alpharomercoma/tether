import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { decode, encode } from '../bytes'
import {
  derivePairing,
  exportPublicKey,
  fingerprint,
  type DeviceKeys,
  type Pairing,
} from '../crypto/pairing'
import { decodeInvite, encodeInvite } from '../identity/invite'
import {
  forgetPeer,
  listPeers,
  loadOrCreateDeviceKeys,
  rememberPeer,
  type PairedPeer,
} from '../identity/store'
import { openHistory, type Message } from '../store/history'
import { startSync } from '../store/sync'
import { createRelayLink } from '../transport/relay-link'
import type { Link, LinkState } from '../transport/link'
import { defaultDeviceName } from './device-name'

/**
 * The one place identity, transport, and history are wired together.
 *
 * Screens read this and stay presentational, which keeps the honest-presence rule in a
 * single spot: `linkState` here is derived only from a live connection, never from the
 * existence of a pairing record.
 */

const HISTORY_WINDOW = 200

export type Phase = 'loading' | 'unpaired' | 'verifying' | 'ready'

export interface TetherApi {
  phase: Phase
  /** Stable id for this device, used to attribute messages. */
  selfId: string
  /** This device's own invite, to show to the other device. */
  invite: string
  deviceName: string
  peer: PairedPeer | null
  /** Name of the peer being paired with, or already paired. */
  peerName: string
  linkState: LinkState
  /** Round-trip time in ms while connected, else null. */
  rtt: number | null
  /** When the peer was last genuinely reachable. Zero means never. */
  lastSeenAt: number
  /** Set once a pairing is derived and awaiting the safety-code check. */
  safetyCode: string[] | null
  messages: Message[]
  busy: boolean

  beginPairing(inviteText: string): Promise<void>
  confirmPairing(): Promise<void>
  cancelPairing(): void
  sendText(body: string): Promise<void>
  unpair(): Promise<void>
  clearHistory(): Promise<void>
}

/** Incoming chat is a serialised Message; anything else on that channel is dropped. */
function parseMessage(text: string): Message | undefined {
  try {
    const value = JSON.parse(text) as Message
    if (value?.id && value.deviceId && typeof value.counter === 'number') return value
  } catch {
    // Fall through — a malformed message is not worth taking the app down for.
  }
  console.warn('tether: ignored an unreadable chat message')
  return undefined
}

export function useTether(): TetherApi {
  const [phase, setPhase] = useState<Phase>('loading')
  const [keys, setKeys] = useState<DeviceKeys | null>(null)
  const [selfId, setSelfId] = useState('')
  const [invite, setInvite] = useState('')
  const [peer, setPeer] = useState<PairedPeer | null>(null)
  const [lastSeenAt, setLastSeenAt] = useState(0)
  /** Mirrors `peer` for effects that must not re-run when it is restamped. */
  const peerRef = useRef<PairedPeer | null>(null)
  peerRef.current = peer
  const [linkState, setLinkState] = useState<LinkState>('disconnected')
  const [rtt, setRtt] = useState<number | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)

  /** Held while the safety code is on screen, before the pairing is committed. */
  const [candidate, setCandidate] = useState<{ pairing: Pairing; peer: PairedPeer } | null>(null)

  const history = useMemo(() => openHistory(), [])
  const link = useRef<Link | null>(null)
  const deviceName = useMemo(defaultDeviceName, [])

  const refreshMessages = useCallback(async () => {
    setMessages(await history.recent(HISTORY_WINDOW))
  }, [history])

  // Load identity and any existing pairing once, on open.
  useEffect(() => {
    let cancelled = false

    void (async () => {
      const loaded = await loadOrCreateDeviceKeys()
      const publicKey = await exportPublicKey(loaded.publicKey)
      const [paired] = await listPeers()
      if (cancelled) return

      setKeys(loaded)
      setSelfId(await fingerprint(publicKey))
      setInvite(encodeInvite({ publicKey, name: defaultDeviceName() }))
      setPeer(paired ?? null)
      setLastSeenAt(paired?.lastSeenAt ?? 0)
      await refreshMessages()
      if (!cancelled) setPhase(paired ? 'ready' : 'unpaired')
    })()

    return () => {
      cancelled = true
    }
  }, [refreshMessages])

  // Connect whenever there is a committed pairing.
  useEffect(() => {
    if (phase !== 'ready' || !keys || !peer) return

    let live: Link | undefined
    let stopSync: (() => void) | undefined
    let cancelled = false

    void (async () => {
      const pairing = await derivePairing(keys.privateKey, peer.publicKey)
      if (cancelled) return

      live = createRelayLink(pairing)
      link.current = live
      setLinkState(live.state)

      live.onStateChange(setLinkState)
      live.on('chat', data => {
        void (async () => {
          const incoming = parseMessage(decode(data))
          if (!incoming) return
          await history.append(incoming)
          await refreshMessages()
        })()
      })
      stopSync = startSync({ link: live, history, onMessages: () => void refreshMessages() })
    })()

    return () => {
      cancelled = true
      stopSync?.()
      live?.close()
      link.current = null
      setLinkState('disconnected')
      setRtt(null)
    }
  }, [phase, keys, peer, history, refreshMessages])

  // Latency, sampled while connected. Also doubles as a liveness check.
  useEffect(() => {
    if (linkState !== 'connected') {
      setRtt(null)
      return
    }

    const sample = async () => {
      try {
        setRtt(Math.round(await link.current!.rtt()))
      } catch {
        setRtt(null)
      }
    }

    void sample()
    const timer = setInterval(() => void sample(), 4000)
    return () => clearInterval(timer)
  }, [linkState])

  // Keep "last seen" truthful: stamp it while the peer is genuinely reachable. Writing
  // only to storage left the header claiming a device had never connected moments after
  // it disconnected.
  //
  // This is deliberately separate from `peer` rather than a field on it: `peer` is a
  // dependency of the connect effect, so restamping it there would tear the link down
  // and rebuild it on every tick.
  useEffect(() => {
    if (linkState !== 'connected' || !peerRef.current) return

    const stamp = () => {
      const now = Date.now()
      setLastSeenAt(now)
      if (peerRef.current) void rememberPeer({ ...peerRef.current, lastSeenAt: now })
    }

    stamp()
    const timer = setInterval(stamp, 10_000)
    return () => clearInterval(timer)
  }, [linkState])

  const beginPairing = useCallback(
    async (inviteText: string) => {
      if (!keys) throw new Error('identity is not ready yet')

      const decoded = decodeInvite(inviteText)
      const pairing = await derivePairing(keys.privateKey, decoded.publicKey)

      setCandidate({
        pairing,
        peer: {
          id: await fingerprint(decoded.publicKey),
          name: decoded.name || 'Unnamed device',
          publicKey: decoded.publicKey,
          pairedAt: Date.now(),
          lastSeenAt: 0,
        },
      })
      setPhase('verifying')
    },
    [keys],
  )

  const confirmPairing = useCallback(async () => {
    if (!candidate) return
    await rememberPeer(candidate.peer)
    setPeer(candidate.peer)
    setCandidate(null)
    setPhase('ready')
  }, [candidate])

  const cancelPairing = useCallback(() => {
    setCandidate(null)
    setPhase('unpaired')
  }, [])

  const sendText = useCallback(
    async (body: string) => {
      const text = body.trim()
      if (!text || !selfId) return

      const counter = await history.nextCounter(selfId)
      const message: Message = {
        id: `${selfId}:${counter}`,
        deviceId: selfId,
        counter,
        kind: 'text',
        body: text,
        sentAt: Date.now(),
      }

      await history.append(message)
      await refreshMessages()

      if (link.current?.state === 'connected') {
        setBusy(true)
        try {
          await link.current.send('chat', encode(JSON.stringify(message)))
        } finally {
          setBusy(false)
        }
      }
    },
    [history, refreshMessages, selfId],
  )

  const unpair = useCallback(async () => {
    if (peer) await forgetPeer(peer.id)
    setPeer(null)
    setLastSeenAt(0)
    setPhase('unpaired')
  }, [peer])

  const clearHistory = useCallback(async () => {
    await history.clearAll()
    await refreshMessages()
  }, [history, refreshMessages])

  return {
    phase,
    selfId,
    invite,
    deviceName,
    peer,
    peerName: candidate?.peer.name ?? peer?.name ?? 'the other device',
    linkState,
    rtt,
    lastSeenAt,
    safetyCode: candidate?.pairing.safetyCode ?? null,
    messages,
    busy,
    beginPairing,
    confirmPairing,
    cancelPairing,
    sendText,
    unpair,
    clearHistory,
  }
}
