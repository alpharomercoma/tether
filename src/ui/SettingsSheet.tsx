import { useState } from 'react'

import { signIn, signOut, type Account } from '../identity/account'

export interface SettingsSheetProps {
  peerName: string
  account: Account | null
  signInAvailable: boolean
  onClose(): void
  onClearHistory(): Promise<void>
  onUnpair(): Promise<void>
}

export function SettingsSheet({
  peerName,
  account,
  signInAvailable,
  onClose,
  onClearHistory,
  onUnpair,
}: SettingsSheetProps) {
  const [confirming, setConfirming] = useState<'history' | 'unpair' | null>(null)

  return (
    <div className="fixed inset-0 z-10 flex flex-col justify-end bg-hull-950/70 backdrop-blur-sm">
      <button
        type="button"
        className="flex-1"
        aria-label="Close settings"
        onClick={onClose}
      />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="settings-title"
        className="mx-auto w-full max-w-2xl rounded-t-2xl border-t border-hull-800 bg-hull-900 px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <h2 id="settings-title" className="text-sm font-medium text-hull-50">
          Settings
        </h2>

        {signInAvailable && <AccountRow account={account} />}

        <div className="mt-4 space-y-1">
          <Row
            label="Clear this conversation"
            // Deliberately explicit: there is no server to delete from, and no way to
            // reach into the other device. Promising otherwise would be a lie.
            note={`Wipes history on this device only. ${peerName} keeps its own copy until you clear it there too.`}
            danger={confirming === 'history'}
            actionLabel={confirming === 'history' ? 'Yes, clear it' : 'Clear'}
            onAction={async () => {
              if (confirming !== 'history') return setConfirming('history')
              await onClearHistory()
              setConfirming(null)
              onClose()
            }}
          />

          <Row
            label={`Unpair from ${peerName}`}
            note="You will need to swap pairing codes again to reconnect."
            danger={confirming === 'unpair'}
            actionLabel={confirming === 'unpair' ? 'Yes, unpair' : 'Unpair'}
            onAction={async () => {
              if (confirming !== 'unpair') return setConfirming('unpair')
              await onUnpair()
              onClose()
            }}
          />
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-5 w-full rounded-lg border border-hull-700 px-4 py-2.5 text-sm text-hull-300 transition-colors hover:border-hull-600 hover:text-hull-100"
        >
          Done
        </button>
      </div>
    </div>
  )
}

/**
 * Sign-in is presented for what it is. Saying "signed in securely" here would be a
 * lie: with no backend to verify the token against, this only supplies a name.
 */
function AccountRow({ account }: { account: Account | null }) {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const run = async (action: () => Promise<void>) => {
    setBusy(true)
    setProblem(null)
    try {
      await action()
    } catch {
      setProblem('That did not go through. You can keep using Tether either way.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mt-4 rounded-lg border border-hull-800 p-3.5">
      <div className="flex items-center gap-3">
        {account?.photoUrl ? (
          <img src={account.photoUrl} alt="" className="h-8 w-8 shrink-0 rounded-full" />
        ) : (
          <div className="h-8 w-8 shrink-0 rounded-full bg-hull-800" />
        )}

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-hull-100">
            {account?.name ?? 'Not signed in'}
          </p>
          <p className="truncate text-xs text-hull-500">
            {account?.email ?? 'Optional — only sets your name and picture'}
          </p>
        </div>

        <button
          type="button"
          disabled={busy}
          onClick={() => void run(account ? signOut : signIn)}
          className="shrink-0 rounded-md border border-hull-700 px-2.5 py-1 text-xs text-hull-300 transition-colors hover:border-hull-600 hover:text-hull-100 disabled:opacity-40"
        >
          {account ? 'Sign out' : 'Sign in'}
        </button>
      </div>

      <p className="mt-2.5 text-xs leading-relaxed text-hull-500">
        Signing in does not secure anything. Tether has no server to check a Google account
        against — what protects your devices is the pairing and the emoji you matched.
      </p>

      {problem && <p className="mt-2 text-xs text-hull-400">{problem}</p>}
    </div>
  )
}

function Row({
  label,
  note,
  danger,
  actionLabel,
  onAction,
}: {
  label: string
  note: string
  danger: boolean
  actionLabel: string
  onAction(): Promise<void>
}) {
  return (
    <div className="flex items-start gap-4 border-b border-hull-850 py-3.5 last:border-0">
      <div className="min-w-0 flex-1">
        <p className="text-sm text-hull-100">{label}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-hull-500">{note}</p>
      </div>
      <button
        type="button"
        onClick={() => void onAction()}
        className={[
          'shrink-0 rounded-md border px-2.5 py-1 text-xs transition-colors',
          danger
            ? 'border-hull-400 text-hull-50'
            : 'border-hull-700 text-hull-300 hover:border-hull-600 hover:text-hull-100',
        ].join(' ')}
      >
        {actionLabel}
      </button>
    </div>
  )
}
