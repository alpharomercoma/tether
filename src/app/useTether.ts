import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { decode, encode, type Bytes } from '../bytes'
import {
  derivePairing,
  exportPublicKey,
  fingerprint,
  type DeviceKeys,
} from '../crypto/pairing'
import { decodeInvite, encodeInvite } from '../identity/invite'
import {
  forgetPeer,
  listPeers,
  loadDeviceName,
  loadOrCreateDeviceKeys,
  rememberPeer,
  saveDeviceName,
  type PairedPeer,
} from '../identity/store'
import { reencodeImage, type SendMode } from '../files/compress'
import { createMemorySink, createOpfsSink } from '../files/sink'
import { receiveFiles, sendFile } from '../files/transfer'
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
  /** This device's keypair and public point, for flows that pair out of band. */
  keys: DeviceKeys | null
  publicKey: Bytes | null
  /** This device's own invite, to show to the other device. */
  invite: string
  deviceName: string
  /** Renames this device, and tells the paired one. */
  renameDevice(name: string): Promise<void>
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
  /** Bytes of not-saved files received this session, by message id. */
  ephemeralBlobs: Map<string, Blob>
  busy: boolean

  /** Live progress by message id, 0 to 1, for transfers still moving. */
  transfers: Record<string, number>

  /**
   * Takes over a link that was established out of band (the offline QR path) instead
   * of building a relay link. The safety code is still confirmed before it is used.
   */
  adoptOfflineLink(peer: PairedPeer, link: Link, safetyCode: string[]): void
  beginPairing(inviteText: string): Promise<void>
  confirmPairing(): Promise<void>
  cancelPairing(): void
  sendText(body: string, options?: { save?: boolean }): Promise<void>
  /** Reads this device's clipboard and sends it across. */
  sendClip(options?: { save?: boolean }): Promise<void>
  send(file: File, mode: SendMode, options?: { save?: boolean }): Promise<void>
  /** Drops one not-saved message from this session immediately. */
  forget(id: string): void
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
  const [publicKey, setPublicKey] = useState<Bytes | null>(null)
  const [peer, setPeer] = useState<PairedPeer | null>(null)
  const [lastSeenAt, setLastSeenAt] = useState(0)
  /** Mirrors `peer` for effects that must not re-run when it is restamped. */
  const peerRef = useRef<PairedPeer | null>(null)
  peerRef.current = peer
  const [linkState, setLinkState] = useState<LinkState>('disconnected')
  const [rtt, setRtt] = useState<number | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const [transfers, setTransfers] = useState<Record<string, number>>({})
  /**
   * Messages the user asked not to keep. They live here and nowhere else — not in
   * IndexedDB, not in the reconciliation log — so closing the tab is what ends them.
   */
  const [session, setSession] = useState<Message[]>([])
  /** Bytes of not-saved files, held only for as long as this session lasts. */
  const [ephemeralBlobs, setEphemeralBlobs] = useState(new Map<string, Blob>())

  /** Held while the safety code is on screen, before the pairing is committed. */
  const [candidate, setCandidate] = useState<{
    safetyCode: string[]
    peer: PairedPeer
    /** Present when the link already exists, from the offline path. */
    link?: Link
  } | null>(null)

  /** A link handed to us rather than created here. Cleared when it closes. */
  const adopted = useRef<Link | null>(null)

  const history = useMemo(() => openHistory(), [])
  const link = useRef<Link | null>(null)
  const [deviceName, setDeviceName] = useState(defaultDeviceName)
  /** Read inside the connect effect, which must not re-run when the name changes. */
  const nameRef = useRef(deviceName)
  nameRef.current = deviceName

  const refreshMessages = useCallback(async () => {
    setMessages(await history.recent(HISTORY_WINDOW))
  }, [history])

  const setProgress = useCallback((id: string, fraction: number) => {
    setTransfers(current => ({ ...current, [id]: fraction }))
  }, [])

  const clearProgress = useCallback((id: string) => {
    setTransfers(({ [id]: _done, ...rest }) => rest)
  }, [])

  // Load identity and any existing pairing once, on open.
  useEffect(() => {
    let cancelled = false

    void (async () => {
      const loaded = await loadOrCreateDeviceKeys()
      const publicKey = await exportPublicKey(loaded.publicKey)
      const [paired] = await listPeers()
      if (cancelled) return

      const name = await loadDeviceName(defaultDeviceName())
      if (cancelled) return

      setKeys(loaded)
      setSelfId(await fingerprint(publicKey))
      setPublicKey(publicKey)
      setDeviceName(name)
      setInvite(encodeInvite({ publicKey, name }))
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
    let stopReceiving: (() => void) | undefined
    let cancelled = false

    void (async () => {
      const pairing = await derivePairing(keys.privateKey, peer.publicKey)
      if (cancelled) return

      // An offline pairing arrives already connected; only the relay path needs a
      // link built here.
      live = adopted.current ?? createRelayLink(pairing)
      link.current = live
      setLinkState(live.state)

      live.onStateChange(setLinkState)
      live.on('chat', data => {
        void (async () => {
          const incoming = parseMessage(decode(data))
          if (!incoming) return

          if (incoming.ephemeral) {
            setSession(current => [...current, incoming])
            return
          }

          await history.append(incoming)
          await refreshMessages()
        })()
      })
      stopSync = startSync({
        link: live,
        history,
        deviceName: nameRef.current,
        onMessages: () => void refreshMessages(),
        onPeerName: name => {
          // A rename on the other device should show up here, not stay frozen at
          // whatever it called itself when the two were first paired.
          setPeer(current => {
            if (!current || current.name === name) return current
            const renamed = { ...current, name }
            void rememberPeer(renamed)
            return renamed
          })
        },
      })

      stopReceiving = receiveFiles(live, {
        createSink: async file =>
          // The choice has to happen here, before the first slice lands: an unsaved
          // file must never be written out and then tidied up afterwards.
          file.ephemeral ? createMemorySink() : createOpfsSink(file.name),
        onProgress: (fraction, file) => setProgress(file.id, fraction),
        onComplete: async received => {
          clearProgress(received.id)

          // The transfer id is the id of the message describing the file, so bytes and
          // message match exactly rather than by filename — two files called the same
          // thing used to be indistinguishable here.
          if (received.ephemeral) {
            setEphemeralBlobs(current => new Map(current).set(received.id, received.blob))
            return
          }

          const existing = (await history.recent(HISTORY_WINDOW)).find(
            message => message.id === received.id,
          )
          if (existing?.file) {
            await history.append({
              ...existing,
              file: { ...existing.file, storedName: received.storedName },
            })
          }
          await refreshMessages()
        },
        onError: (error, file) => {
          clearProgress(file.id)
          console.warn(`tether: ${file.name} did not finish`, error)
        },
      })
    })()

    return () => {
      cancelled = true
      stopSync?.()
      stopReceiving?.()
      live?.close()
      adopted.current = null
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
        safetyCode: pairing.safetyCode,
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

  const adoptOfflineLink = useCallback(
    (offlinePeer: PairedPeer, offlineLink: Link, safetyCode: string[]) => {
      adopted.current = offlineLink
      setCandidate({ safetyCode, peer: offlinePeer, link: offlineLink })
      setPhase('verifying')
    },
    [],
  )

  const confirmPairing = useCallback(async () => {
    if (!candidate) return
    await rememberPeer(candidate.peer)
    setPeer(candidate.peer)
    setLastSeenAt(candidate.link ? Date.now() : 0)
    setCandidate(null)
    setPhase('ready')
  }, [candidate])

  const cancelPairing = useCallback(() => {
    // Refusing the safety check must drop the connection, not merely hide it.
    adopted.current?.close()
    adopted.current = null
    setCandidate(null)
    setPhase('unpaired')
  }, [])

  const write = useCallback(
    async (kind: 'text' | 'clip', body: string, save = true) => {
      const text = kind === 'clip' ? body : body.trim()
      if (!text || !selfId) return

      if (!save) {
        // Nothing to store and nothing to reconcile, so this only works live — there
        // is nowhere to hold it until the other device comes back.
        if (link.current?.state !== 'connected') {
          throw new Error('Connect to the other device before sending something unsaved.')
        }

        const fleeting: Message = {
          id: `once:${crypto.randomUUID()}`,
          deviceId: selfId,
          counter: 0,
          kind,
          body: text,
          sentAt: Date.now(),
          ephemeral: true,
        }

        setSession(current => [...current, fleeting])
        await link.current.send('chat', encode(JSON.stringify(fleeting)))
        return
      }

      const counter = await history.nextCounter(selfId)
      const message: Message = {
        id: `${selfId}:${counter}`,
        deviceId: selfId,
        counter,
        kind,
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

  const sendText = useCallback(
    (body: string, { save = true } = {}) => write('text', body, save),
    [write],
  )

  const sendClip = useCallback(
    async ({ save = true } = {}) => {
      let text: string
      try {
        text = await navigator.clipboard.readText()
      } catch {
        throw new Error('This browser will not let the page read the clipboard.')
      }

      if (!text) throw new Error('The clipboard is empty.')
      await write('clip', text, save)
    },
    [write],
  )

  const send = useCallback(
    async (file: File, mode: SendMode, { save = true } = {}) => {
      if (!selfId) return
      if (link.current?.state !== 'connected') {
        throw new Error('Connect to the other device before sending a file.')
      }

      // Lossy re-encoding happens up front, on the whole image, so the size shown to
      // the sender is the size that actually goes over the wire.
      const payload = mode === 'lossy' ? await reencodeImage(file, { quality: 0.7 }) : file

      const counter = save ? await history.nextCounter(selfId) : 0
      const message: Message = {
        id: save ? `${selfId}:${counter}` : `once:${crypto.randomUUID()}`,
        deviceId: selfId,
        counter,
        kind: 'file',
        body: file.name,
        sentAt: Date.now(),
        ephemeral: !save,
        file: { size: payload.size, mimeType: payload.type || 'application/octet-stream' },
      }

      if (save) {
        await history.append(message)
        await refreshMessages()
      } else {
        setSession(current => [...current, message])
      }
      await link.current.send('chat', encode(JSON.stringify(message)))

      setBusy(true)
      try {
        await sendFile(
          link.current,
          {
            stream: payload.stream(),
            size: payload.size,
            name: file.name,
            mimeType: message.file!.mimeType,
            mode,
            ephemeral: !save,
            // Matching bytes to message by id rather than filename.
            transferId: message.id,
          },
          fraction => setProgress(message.id, fraction),
        )
      } finally {
        setBusy(false)
        clearProgress(message.id)
      }
    },
    [clearProgress, history, refreshMessages, selfId, setProgress],
  )

  const renameDevice = useCallback(
    async (name: string) => {
      const trimmed = name.trim()
      if (!trimmed || !publicKey) return

      await saveDeviceName(trimmed)
      setDeviceName(trimmed)
      setInvite(encodeInvite({ publicKey, name: trimmed }))

      // Tell the peer straight away rather than waiting for the next connection.
      if (link.current?.state === 'connected') {
        await link.current
          .send('sync', encode(JSON.stringify({ type: 'hello', name: trimmed })))
          .catch(() => {})
      }
    },
    [publicKey],
  )

  const forget = useCallback((id: string) => {
    setSession(current => current.filter(message => message.id !== id))
    setEphemeralBlobs(current => {
      const next = new Map(current)
      next.delete(id)
      return next
    })
  }, [])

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

  /**
   * What the chat shows: the stored log plus anything unsaved from this session,
   * in the order it happened. The two are kept apart everywhere else precisely so the
   * unsaved ones cannot leak into storage or reconciliation.
   */
  const timeline = useMemo(
    () => [...messages, ...session].sort((a, b) => a.sentAt - b.sentAt),
    [messages, session],
  )

  return {
    phase,
    selfId,
    keys,
    publicKey,
    invite,
    deviceName,
    renameDevice,
    peer,
    peerName: candidate?.peer.name ?? peer?.name ?? 'the other device',
    linkState,
    rtt,
    lastSeenAt,
    safetyCode: candidate?.safetyCode ?? null,
    messages: timeline,
    ephemeralBlobs,
    busy,
    transfers,
    adoptOfflineLink,
    beginPairing,
    confirmPairing,
    cancelPairing,
    sendText,
    sendClip,
    send,
    forget,
    unpair,
    clearHistory,
  }
}
