import { useEffect, useState } from 'react'
import { QrCode } from './QrCode'
import { QrScanner } from './QrScanner'
import type { OfflinePairing } from '../app/useOfflinePairing'

export interface OfflinePairScreenProps {
  pairing: OfflinePairing
  onCancel(): void
}

/**
 * Pairing with no internet at all.
 *
 * Someone has to go first, so the screen asks who rather than guessing. From there it
 * is two scans: one device shows a code, the other scans it and shows its reply, and
 * the first scans that back.
 */
export function OfflinePairScreen({ pairing, onCancel }: OfflinePairScreenProps) {
  const [role, setRole] = useState<'unchosen' | 'shows-first' | 'scans-first'>('unchosen')

  useEffect(() => {
    if (role === 'shows-first') void pairing.startAsOfferer()
    if (role === 'scans-first') pairing.startAsAnswerer()
  }, [role, pairing])

  if (role === 'unchosen') {
    return (
      <Frame
        title="Pair without internet"
        note="One device shows a code and the other scans it. It does not matter which, as long as you pick different ones."
        onCancel={onCancel}
      >
        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setRole('shows-first')}
            className="w-full rounded-lg bg-hull-100 px-4 py-2.5 text-sm font-medium text-hull-950"
          >
            This device shows first
          </button>
          <button
            type="button"
            onClick={() => setRole('scans-first')}
            className="w-full rounded-lg border border-hull-700 px-4 py-2.5 text-sm text-hull-200 transition-colors hover:border-hull-600"
          >
            This device scans first
          </button>
        </div>
      </Frame>
    )
  }

  if (pairing.scanning) {
    return (
      <QrScanner
        instruction={pairing.step === 'scan-offer' ? 'Scan their code' : 'Scan their reply'}
        onCancel={onCancel}
        onScan={code => void pairing.accept(code)}
      />
    )
  }

  if (pairing.code) {
    return (
      <Frame
        title={
          pairing.step === 'show-answer'
            ? 'Now show them this'
            : 'Scan this on the other device'
        }
        note={
          pairing.step === 'show-answer'
            ? 'Point the other device at this to finish.'
            : 'Once they have scanned it, they will show you a code to scan back.'
        }
        onCancel={onCancel}
      >
        <div className="flex flex-col items-center gap-5">
          <QrCode value={pairing.code} size={232} />
          {pairing.step === 'show-offer' && (
            <button
              type="button"
              onClick={pairing.scanReply}
              className="w-full rounded-lg bg-hull-100 px-4 py-2.5 text-sm font-medium text-hull-950"
            >
              They've scanned it — show me their code
            </button>
          )}
        </div>
      </Frame>
    )
  }

  return (
    <Frame
      title="Getting ready"
      note="Working out how this device can be reached."
      onCancel={onCancel}
    >
      {pairing.error && (
        <p role="alert" className="text-center text-sm text-hull-100">
          {pairing.error}
        </p>
      )}
    </Frame>
  )
}

function Frame({
  title,
  note,
  children,
  onCancel,
}: {
  title: string
  note: string
  children: React.ReactNode
  onCancel(): void
}) {
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center gap-8 px-6 py-10">
        <header className="space-y-2 text-center">
          <h1 className="display text-xl font-semibold text-hull-50">{title}</h1>
          <p className="text-sm leading-relaxed text-hull-300">{note}</p>
        </header>

        {children}

        <button
          type="button"
          onClick={onCancel}
          className="text-center text-xs text-hull-500 transition-colors hover:text-hull-300"
        >
          Cancel
        </button>
      </div>
    </main>
  )
}
