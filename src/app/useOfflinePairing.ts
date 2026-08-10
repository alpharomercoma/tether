import { useCallback, useMemo, useRef, useState } from 'react'
import { derivePairing, fingerprint, type DeviceKeys } from '../crypto/pairing'
import {
  decodeInvite,
  encodeInvite,
  joinOfflineCode,
  splitOfflineCode,
} from '../identity/invite'
import type { PairedPeer } from '../identity/store'
import { answerOverQr, offerOverQr, type QrSession } from '../transport/qr-link'
import type { Link } from '../transport/link'
import type { Bytes } from '../bytes'

/**
 * Drives the two-scan handshake used when there is no relay to reach.
 *
 * Each code carries both halves at once — who this device is, and how to reach it — so
 * the whole thing takes two scans rather than four.
 */

export type OfflineStep =
  'idle' | 'show-offer' | 'scan-offer' | 'show-answer' | 'scan-answer'

export interface OfflinePairing {
  step: OfflineStep
  /** The code to display, once there is one. */
  code: string | null
  scanning: boolean
  error: string | null
  startAsOfferer(): Promise<void>
  startAsAnswerer(): void
  scanReply(): void
  accept(scanned: string): Promise<void>
}

export interface OfflinePairingOptions {
  keys: DeviceKeys | null
  publicKey: Bytes | null
  deviceName: string
  /** Called once the link is up and the peer's identity is known. */
  onPaired(peer: PairedPeer, link: Link, safetyCode: string[]): void
}

export function useOfflinePairing({
  keys,
  publicKey,
  deviceName,
  onPaired,
}: OfflinePairingOptions): OfflinePairing {
  const [step, setStep] = useState<OfflineStep>('idle')
  const [code, setCode] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const session = useRef<QrSession | null>(null)

  const invite = useMemo(
    () => (publicKey ? encodeInvite({ publicKey, name: deviceName }) : null),
    [publicKey, deviceName],
  )

  /** Turns a scanned code into a committed pairing once the link is up. */
  const settle = useCallback(
    async (peerInvite: string, live: Link) => {
      if (!keys) throw new Error('identity is not ready yet')

      const decoded = decodeInvite(peerInvite)
      const pairing = await derivePairing(keys.privateKey, decoded.publicKey)

      onPaired(
        {
          id: await fingerprint(decoded.publicKey),
          name: decoded.name || 'Unnamed device',
          publicKey: decoded.publicKey,
          pairedAt: Date.now(),
          lastSeenAt: Date.now(),
        },
        live,
        pairing.safetyCode,
      )
    },
    [keys, onPaired],
  )

  const startAsOfferer = useCallback(async () => {
    if (!invite) return
    setError(null)

    try {
      // No pairing yet: this device has no idea who will scan the code. The session
      // description does not depend on the peer, so it can be built now and keyed the
      // moment their reply arrives.
      const started = await offerOverQr()
      session.current = started
      setCode(joinOfflineCode(invite, started.code))
      setStep('show-offer')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not get ready to pair.')
    }
  }, [invite])

  const startAsAnswerer = useCallback(() => {
    setError(null)
    setStep('scan-offer')
  }, [])

  const scanReply = useCallback(() => setStep('scan-answer'), [])

  const accept = useCallback(
    async (scanned: string) => {
      if (!keys || !invite) return
      setError(null)

      try {
        const { invite: peerInvite, sessionCode } = splitOfflineCode(scanned)
        const peerKey = decodeInvite(peerInvite).publicKey
        const pairing = await derivePairing(keys.privateKey, peerKey)

        if (step === 'scan-offer') {
          const started = await answerOverQr()
          session.current = started
          await started.accept(sessionCode, pairing)
          setCode(joinOfflineCode(invite, started.code))
          setStep('show-answer')
          await settle(peerInvite, started.link)
          return
        }

        const started = session.current
        if (!started) throw new Error('That pairing is no longer in progress.')
        await started.accept(sessionCode, pairing)
        setStep('idle')
        await settle(peerInvite, started.link)
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : 'That code did not work.')
        setStep('idle')
      }
    },
    [invite, keys, settle, step],
  )

  return {
    step,
    code,
    scanning: step === 'scan-offer' || step === 'scan-answer',
    error,
    startAsOfferer,
    startAsAnswerer,
    scanReply,
    accept,
  }
}
