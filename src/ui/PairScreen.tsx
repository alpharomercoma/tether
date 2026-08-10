import { useState } from 'react'
import { Cord } from './Cord'

export interface PairScreenProps {
  /** This device's pairing code, shown for the other device to read. */
  invite: string
  deviceName: string
  onPair(inviteText: string): Promise<void>
}

export function PairScreen({ invite, deviceName, onPair }: PairScreenProps) {
  const [entered, setEntered] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [pairing, setPairing] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(invite)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setError('Copying is blocked here. Select the code and copy it by hand.')
    }
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    setError(null)
    setPairing(true)
    try {
      await onPair(entered)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That pairing code did not work.')
    } finally {
      setPairing(false)
    }
  }

  return (
    <main className="mx-auto flex h-full w-full max-w-lg flex-col justify-center gap-10 px-6 py-10">
      <header className="flex flex-col items-center gap-5 text-center">
        <Cord state="disconnected" width={200} />
        <div className="space-y-2">
          <h1 className="display text-2xl font-semibold text-hull-50">Pair your two devices</h1>
          <p className="text-sm leading-relaxed text-hull-300">
            Swap the codes below. Each device needs the other's, so do this once in each
            direction.
          </p>
        </div>
      </header>

      <section className="space-y-3">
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

      <form onSubmit={submit} className="space-y-3">
        <label htmlFor="peer-code" className="block text-sm font-medium text-hull-100">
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

        {error && (
          <p role="alert" className="text-sm text-hull-100">
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={!entered.trim() || pairing}
          className="w-full rounded-lg bg-hull-100 px-4 py-2.5 text-sm font-medium text-hull-950 transition-opacity disabled:opacity-30"
        >
          {pairing ? 'Pairing' : 'Pair'}
        </button>
      </form>
    </main>
  )
}
