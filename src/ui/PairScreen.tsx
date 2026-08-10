import { useState } from 'react'
import { Cord } from './Cord'
import { QrCode } from './QrCode'
import { QrScanner } from './QrScanner'

export interface PairScreenProps {
  /** This device's pairing code, shown for the other device to read. */
  invite: string
  deviceName: string
  onPair(inviteText: string): Promise<void>
  onPairOffline(): void
}

export function PairScreen({ invite, deviceName, onPair, onPairOffline }: PairScreenProps) {
  const [entered, setEntered] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [pairing, setPairing] = useState(false)
  const [scanning, setScanning] = useState(false)
  const [showCode, setShowCode] = useState(false)

  const pairWith = async (code: string) => {
    setError(null)
    setPairing(true)
    try {
      await onPair(code)
    } catch (failure) {
      setError(
        failure instanceof Error ? failure.message : 'That pairing code did not work.',
      )
    } finally {
      setPairing(false)
    }
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invite)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Copying is blocked here. Select the code and copy it by hand.')
    }
  }

  if (scanning) {
    return (
      <QrScanner
        instruction="Point at the other device"
        onCancel={() => setScanning(false)}
        onScan={code => {
          setScanning(false)
          void pairWith(code)
        }}
      />
    )
  }

  return (
    // The screen must scroll: with the written code expanded this is taller than a
    // phone viewport, and a centred flex column simply clips and overlaps instead.
    <main className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center gap-8 px-6 py-10">
        <header className="flex flex-col items-center gap-5 text-center">
          <Cord state="disconnected" width={200} />
          <div className="space-y-2">
            <h1 className="display text-2xl font-semibold text-hull-50">
              Pair your two devices
            </h1>
            <p className="text-sm leading-relaxed text-hull-300">
              Scan this on your other device, then scan its code back here. Nothing leaves
              the two of them.
            </p>
          </div>
        </header>

        <section className="flex flex-col items-center gap-3">
          <QrCode value={invite} size={216} />
          <p className="text-xs text-hull-500">{deviceName}'s code</p>
        </section>

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => setScanning(true)}
            className="w-full rounded-lg bg-hull-100 px-4 py-2.5 text-sm font-medium text-hull-950"
          >
            Scan the other device
          </button>

          <button
            type="button"
            onClick={onPairOffline}
            className="w-full text-center text-xs text-hull-500 transition-colors hover:text-hull-300"
          >
            No internet on either device? Pair directly
          </button>

          <button
            type="button"
            onClick={() => setShowCode(open => !open)}
            className="w-full text-center text-xs text-hull-500 transition-colors hover:text-hull-300"
          >
            {showCode ? 'Hide the written code' : 'No camera? Use the written code'}
          </button>
        </div>

        {error && (
          <p role="alert" className="text-center text-sm text-hull-100">
            {error}
          </p>
        )}

        {showCode && (
          <div className="space-y-5 border-t border-hull-850 pt-6">
            <section className="space-y-2">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-medium text-hull-100">{deviceName}'s code</h2>
                <button
                  type="button"
                  onClick={() => void copy()}
                  className="rounded-md border border-hull-700 px-2.5 py-1 text-xs text-hull-300 transition-colors hover:border-hull-600 hover:text-hull-100"
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <p className="tabular rounded-lg border border-hull-800 bg-hull-900 p-3 text-[11px] leading-relaxed break-all text-hull-400 select-all">
                {invite}
              </p>
            </section>

            <form
              onSubmit={event => {
                event.preventDefault()
                void pairWith(entered)
              }}
              className="space-y-3"
            >
              <label
                htmlFor="peer-code"
                className="block text-sm font-medium text-hull-100"
              >
                The other device's code
              </label>
              <textarea
                id="peer-code"
                value={entered}
                onChange={event => setEntered(event.target.value)}
                rows={3}
                spellCheck={false}
                autoCapitalize="off"
                autoCorrect="off"
                placeholder="Paste it here"
                className="tabular w-full resize-none rounded-lg border border-hull-800 bg-hull-900 p-3 text-[11px] leading-relaxed break-all text-hull-100 transition-colors outline-none placeholder:font-sans placeholder:text-sm placeholder:text-hull-500 focus:border-hull-600"
              />
              <button
                type="submit"
                disabled={!entered.trim() || pairing}
                className="w-full rounded-lg border border-hull-700 px-4 py-2.5 text-sm text-hull-200 transition-opacity disabled:opacity-30"
              >
                {pairing ? 'Pairing' : 'Pair with this code'}
              </button>
            </form>
          </div>
        )}
      </div>
    </main>
  )
}
