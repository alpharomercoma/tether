import { useState } from 'react'
import type { Message } from '../store/history'

export interface ClipBubbleProps {
  message: Message
  mine: boolean
}

/**
 * Clipboard contents, marked as such and one tap from going back on the clipboard.
 * The whole point is not having to select the text by hand on a phone.
 */
export function ClipBubble({ message, mine }: ClipBubbleProps) {
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(message.body)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      setProblem(
        'This browser will not let the page write to the clipboard. Select and copy instead.',
      )
    }
  }

  return (
    <div
      className={[
        'max-w-full rounded-2xl px-3.5 py-2.5',
        mine ? 'bg-hull-700' : 'border border-hull-800 bg-hull-900',
      ].join(' ')}
    >
      <p className="flex items-center gap-1.5 text-[10px] tracking-wide text-hull-500 uppercase">
        <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden="true">
          <rect
            x="3"
            y="1.5"
            width="6"
            height="9"
            rx="1"
            stroke="currentColor"
            strokeWidth="1.1"
          />
          <path
            d="M4.5 1.5h3"
            stroke="currentColor"
            strokeWidth="1.1"
            strokeLinecap="round"
          />
        </svg>
        Clipboard
      </p>

      <p className="tabular mt-1.5 max-h-40 overflow-y-auto text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-hull-50">
        {message.body}
      </p>

      <button
        type="button"
        onClick={() => void copy()}
        className="mt-2 w-full rounded-md border border-hull-700 px-2.5 py-1.5 text-xs text-hull-200 transition-colors hover:border-hull-600 hover:text-hull-50"
      >
        {copied ? 'Copied' : 'Copy'}
      </button>

      {problem && (
        <p className="mt-2 text-[11px] leading-relaxed text-hull-400">{problem}</p>
      )}
    </div>
  )
}
