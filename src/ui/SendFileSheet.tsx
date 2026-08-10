import { useState } from 'react'
import { chooseMode, type SendMode } from '../files/compress'
import { EPHEMERAL_FILE_LIMIT } from '../files/transfer'

export interface SendFileSheetProps {
  file: File
  onSend(mode: SendMode, options: { save: boolean }): Promise<void>
  onCancel(): void
}

const LABEL: Record<SendMode, string> = {
  raw: 'Original',
  lossless: 'Compressed',
  lossy: 'Smaller image',
}

const NOTE: Record<SendMode, string> = {
  raw: 'Sent exactly as it is.',
  lossless: 'Smaller on the wire. Arrives byte for byte identical.',
  lossy: 'Re-encoded at lower quality. This one changes the file.',
}

export function SendFileSheet({ file, onSend, onCancel }: SendFileSheetProps) {
  const modes = chooseMode(file.type)
  const [mode, setMode] = useState<SendMode>('raw')
  const [unsaved, setUnsaved] = useState(false)
  const canGoUnsaved = file.size <= EPHEMERAL_FILE_LIMIT
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const send = async () => {
    setSending(true)
    setError(null)
    try {
      await onSend(mode, { save: !unsaved })
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That file did not send.')
      setSending(false)
    }
  }

  return (
    <div className="fixed inset-0 z-10 flex flex-col justify-end bg-scrim backdrop-blur-sm">
      <button type="button" className="flex-1" aria-label="Cancel" onClick={onCancel} />

      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-file-title"
        className="mx-auto w-full max-w-2xl rounded-t-2xl border-t border-hull-800 bg-hull-900 px-5 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
      >
        <h2 id="send-file-title" className="truncate text-sm font-medium text-hull-50">
          {file.name}
        </h2>
        <p className="tabular mt-0.5 text-xs text-hull-500">{formatSize(file.size)}</p>

        <fieldset className="mt-4 space-y-1.5">
          <legend className="sr-only">How to send it</legend>
          {modes.map(option => (
            <label
              key={option}
              className={[
                'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                mode === option
                  ? 'border-hull-500 bg-hull-850'
                  : 'border-hull-800 hover:border-hull-700',
              ].join(' ')}
            >
              <input
                type="radio"
                name="mode"
                value={option}
                checked={mode === option}
                onChange={() => setMode(option)}
                className="mt-0.5 accent-hull-100"
              />
              <span className="min-w-0">
                <span className="block text-sm text-hull-100">{LABEL[option]}</span>
                <span className="mt-0.5 block text-xs leading-relaxed text-hull-500">
                  {NOTE[option]}
                </span>
              </span>
            </label>
          ))}
        </fieldset>

        <label
          className={[
            'mt-3 flex items-start gap-3 rounded-lg border p-3 transition-colors',
            canGoUnsaved ? 'cursor-pointer border-hull-800' : 'border-hull-850 opacity-50',
            unsaved ? 'border-dashed border-hull-400' : '',
          ].join(' ')}
        >
          <input
            type="checkbox"
            checked={unsaved}
            disabled={!canGoUnsaved}
            onChange={event => setUnsaved(event.target.checked)}
            className="mt-0.5 accent-hull-100"
          />
          <span className="min-w-0">
            <span className="block text-sm text-hull-100">Don't save it</span>
            <span className="mt-0.5 block text-xs leading-relaxed text-hull-500">
              {canGoUnsaved
                ? 'Held in memory on both devices and gone when Tether closes. It is never written to storage.'
                : `Only for files under ${Math.round(EPHEMERAL_FILE_LIMIT / 1024 / 1024)} MB — an unsaved file has to be held in memory rather than streamed to disk.`}
            </span>
          </span>
        </label>

        {error && (
          <p role="alert" className="mt-3 text-sm text-hull-100">
            {error}
          </p>
        )}

        <div className="mt-5 flex gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="flex-1 rounded-lg border border-hull-700 px-4 py-2.5 text-sm text-hull-300 transition-colors hover:border-hull-600 hover:text-hull-100"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => void send()}
            disabled={sending}
            className="flex-1 rounded-lg bg-hull-100 px-4 py-2.5 text-sm font-medium text-hull-950 transition-opacity disabled:opacity-40"
          >
            {sending ? 'Sending' : 'Send'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`

  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0

  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }

  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`
}
