import { useRef, useState } from 'react'

export interface ComposerProps {
  onSend(body: string): Promise<void>
  disabled: boolean
}

export function Composer({ onSend, disabled }: ComposerProps) {
  const [draft, setDraft] = useState('')
  const field = useRef<HTMLTextAreaElement>(null)

  const send = async () => {
    const body = draft.trim()
    if (!body) return

    setDraft('')
    resize()
    await onSend(body)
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
      <div className="mx-auto flex w-full max-w-2xl items-end gap-2 px-3 py-3">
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
            if (event.key === 'Enter' && !event.shiftKey && matchMedia('(hover: hover)').matches) {
              event.preventDefault()
              void send()
            }
          }}
          placeholder="Message"
          className="max-h-33 min-h-[38px] flex-1 resize-none rounded-2xl border border-hull-800 bg-hull-900 px-3.5 py-2 text-[15px] leading-snug text-hull-50 outline-none transition-colors placeholder:text-hull-500 focus:border-hull-600"
        />

        <button
          type="submit"
          disabled={!draft.trim() || disabled}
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
