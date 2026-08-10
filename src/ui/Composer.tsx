import { useRef, useState } from 'react'

export interface ComposerProps {
  onSend(body: string, options?: { save?: boolean }): Promise<void>
  onAttach(file: File): void
  /**
   * Text is always allowed: it is stored locally and reconciled the next time the
   * devices meet. A file has nowhere to go without a live connection, so attaching is
   * gated separately rather than greying out the whole composer.
   */
  canAttach: boolean
  /** Sends this device's clipboard across. */
  onSendClip(options?: { save?: boolean }): Promise<void>
}

export function Composer({ onSend, onAttach, onSendClip, canAttach }: ComposerProps) {
  const [draft, setDraft] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const [clipError, setClipError] = useState<string | null>(null)
  /**
   * Armed for one message, then disarmed.
   *
   * A sticky mode fails in one direction that actually hurts: believing a message is
   * unsaved when it is not puts a password in permanent storage on two devices. Losing
   * a note to the opposite mistake is merely annoying, so the risk is spent there.
   */
  const [unsaved, setUnsaved] = useState(false)

  const sendClip = async () => {
    setClipError(null)
    try {
      await onSendClip({ save: !unsaved })
      setUnsaved(false)
    } catch (failure) {
      setClipError(
        failure instanceof Error ? failure.message : 'Could not read the clipboard.',
      )
    }
  }

  const send = async () => {
    const body = draft.trim()
    if (!body) return

    setDraft('')
    resize()
    setUnsaved(false)
    await onSend(body, { save: !unsaved })
  }

  // Grow with the text, up to a few lines, then scroll inside.
  const resize = () => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${Math.min(element.scrollHeight, 132)}px`
  }

  return (
    <form
      onSubmit={event => {
        event.preventDefault()
        void send()
      }}
      className="border-t border-hull-850 bg-hull-950"
    >
      {clipError && (
        <p role="alert" className="px-4 pt-2 text-center text-[11px] text-hull-400">
          {clipError}
        </p>
      )}

      {unsaved && (
        <p className="px-4 pt-2 text-center text-[11px] text-hull-400">
          This one won't be kept on either device. It is gone when you close Tether.
        </p>
      )}
      <div className="mx-auto flex w-full max-w-2xl items-end gap-2 px-3 py-3">
        <input
          ref={picker}
          type="file"
          className="sr-only"
          onChange={event => {
            const [file] = event.target.files ?? []
            if (file) onAttach(file)
            // Reset so picking the same file twice in a row still fires.
            event.target.value = ''
          }}
        />
        <button
          type="button"
          onClick={() => picker.current?.click()}
          disabled={!canAttach}
          aria-label="Attach a file"
          className="mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border border-hull-800 text-hull-400 transition-colors hover:border-hull-600 hover:text-hull-100 disabled:opacity-30"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M8 3.5v9M3.5 8h9"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => void sendClip()}
          disabled={!canAttach}
          aria-label="Send my clipboard"
          className="mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border border-hull-800 text-hull-400 transition-colors hover:border-hull-600 hover:text-hull-100 disabled:opacity-30"
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <rect
              x="4"
              y="2"
              width="8"
              height="12"
              rx="1.5"
              stroke="currentColor"
              strokeWidth="1.4"
            />
            <path
              d="M6 2h4"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <button
          type="button"
          onClick={() => setUnsaved(armed => !armed)}
          disabled={!canAttach}
          aria-pressed={unsaved}
          aria-label="Send without saving"
          title="Send without saving"
          className={[
            'mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full border transition-colors disabled:opacity-30',
            // Dashed reads as impermanent without spending colour, which is reserved
            // for link state and must stay that way to be worth anything.
            unsaved
              ? 'border-dashed border-hull-400 bg-hull-800 text-hull-50'
              : 'border-hull-800 text-hull-400 hover:border-hull-600 hover:text-hull-100',
          ].join(' ')}
        >
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M3.5 3.5v9a.5.5 0 0 0 .78.42L8 10.5l3.72 2.42a.5.5 0 0 0 .78-.42v-9"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M2.5 2l11 12"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
            />
          </svg>
        </button>

        <textarea
          ref={field}
          value={draft}
          rows={1}
          onChange={event => {
            setDraft(event.target.value)
            resize()
          }}
          onKeyDown={event => {
            // Enter sends on a physical keyboard; Shift+Enter makes a new line. On a
            // touch keyboard Enter always makes a new line, since there is a send button
            // right there and nothing is more annoying than a message sent early.
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              matchMedia('(hover: hover)').matches
            ) {
              event.preventDefault()
              void send()
            }
          }}
          onPaste={event => {
            // Pasting a screenshot should send the screenshot, not its file name.
            const file = Array.from(event.clipboardData.files)[0]
            if (file && canAttach) {
              event.preventDefault()
              onAttach(file)
            }
          }}
          placeholder="Message"
          className={[
            'max-h-33 min-h-[38px] flex-1 resize-none rounded-2xl bg-hull-900 px-3.5 py-2 text-[15px] leading-snug text-hull-50 outline-none transition-colors placeholder:text-hull-500',
            unsaved
              ? 'border border-dashed border-hull-400'
              : 'border border-hull-800 focus:border-hull-600',
          ].join(' ')}
        />

        <button
          type="submit"
          disabled={!draft.trim()}
          aria-label="Send"
          className="mb-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-hull-100 text-hull-950 transition-opacity disabled:opacity-25"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
            <path
              d="M8 13V3M8 3L3.5 7.5M8 3l4.5 4.5"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
    </form>
  )
}
