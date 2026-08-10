import { useState } from 'react'
import { useTheme, type ThemePreference } from './theme'

export interface SettingsSheetProps {
  peerName: string
  deviceName: string
  onRename(name: string): Promise<void>
  onClose(): void
  onClearHistory(): Promise<void>
  onUnpair(): Promise<void>
}

export function SettingsSheet({
  peerName,
  deviceName,
  onRename,
  onClose,
  onClearHistory,
  onUnpair,
}: SettingsSheetProps) {
  const [confirming, setConfirming] = useState<'history' | 'unpair' | null>(null)

  return (
    <div className="fixed inset-0 z-10 flex flex-col justify-end bg-scrim backdrop-blur-sm">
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

        <DeviceNameRow deviceName={deviceName} onRename={onRename} peerName={peerName} />

        <AppearanceRow />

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
 * What the other device calls this one.
 *
 * This replaces what a Google account would have supplied, and does it better: the
 * name you pick is more useful than the one on your Google profile, and it costs no
 * dependency, no project to keep alive, and no sign-in that secures nothing.
 */
function DeviceNameRow({
  deviceName,
  peerName,
  onRename,
}: {
  deviceName: string
  peerName: string
  onRename(name: string): Promise<void>
}) {
  const [draft, setDraft] = useState(deviceName)
  const [saved, setSaved] = useState(false)

  const changed = draft.trim() !== deviceName && draft.trim().length > 0

  const save = async () => {
    if (!changed) return
    await onRename(draft)
    setSaved(true)
    setTimeout(() => setSaved(false), 2000)
  }

  return (
    <div className="mt-4 rounded-lg border border-hull-800 p-3.5">
      <label htmlFor="device-name" className="block text-sm text-hull-100">
        This device
      </label>

      <div className="mt-2 flex gap-2">
        <input
          id="device-name"
          value={draft}
          maxLength={40}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') void save()
          }}
          className="min-w-0 flex-1 rounded-md border border-hull-800 bg-hull-950 px-2.5 py-1.5 text-sm text-hull-50 outline-none transition-colors focus:border-hull-600"
        />
        <button
          type="button"
          onClick={() => void save()}
          disabled={!changed}
          className="shrink-0 rounded-md border border-hull-700 px-2.5 py-1 text-xs text-hull-300 transition-colors hover:border-hull-600 hover:text-hull-100 disabled:opacity-30"
        >
          {saved ? 'Saved' : 'Rename'}
        </button>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-hull-500">
        {peerName} sees this name. Renaming tells it straight away if it is connected.
      </p>
    </div>
  )
}

const APPEARANCE: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

/** Light, dark, or follow the device. Following is the default. */
function AppearanceRow() {
  const { preference, choose } = useTheme()

  return (
    <div className="mt-3 flex items-center justify-between gap-4 rounded-lg border border-hull-800 p-3.5">
      <p className="text-sm text-hull-100">Appearance</p>

      <div
        role="radiogroup"
        aria-label="Appearance"
        className="flex shrink-0 rounded-md border border-hull-800 p-0.5"
      >
        {APPEARANCE.map(option => (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={preference === option.value}
            onClick={() => choose(option.value)}
            className={[
              'rounded px-2.5 py-1 text-xs transition-colors',
              preference === option.value
                ? 'bg-hull-700 text-hull-50'
                : 'text-hull-500 hover:text-hull-100',
            ].join(' ')}
          >
            {option.label}
          </button>
        ))}
      </div>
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
