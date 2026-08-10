import { useState } from 'react'
import { openReceived } from '../files/sink'
import { formatSize } from './SendFileSheet'
import type { Message } from '../store/history'

export interface FileBubbleProps {
  message: Message
  mine: boolean
  /** 0 to 1 while the transfer is moving, undefined when it is not. */
  progress?: number
  /** Set for a received file that was never written to disk. */
  ephemeralBlob?: Blob
}

export function FileBubble({ message, mine, progress, ephemeralBlob }: FileBubbleProps) {
  const [problem, setProblem] = useState<string | null>(null)
  const details = message.file
  const moving = progress !== undefined && progress < 1

  const save = async () => {
    // An unsaved file was never written out, so its bytes are only here in memory.
    const file =
      ephemeralBlob ?? (details?.storedName && (await openReceived(details.storedName)))
    if (!file) {
      // Origin storage can be evicted by the browser. Say so plainly rather than
      // handing over a download that silently produces nothing.
      setProblem('This file is no longer on this device. Ask for it again.')
      return
    }

    const url = URL.createObjectURL(file)
    const link = document.createElement('a')
    link.href = url
    link.download = message.body
    link.click()
    URL.revokeObjectURL(url)
  }

  const savable = !mine && !moving && (!!ephemeralBlob || !!details?.storedName)

  return (
    <div
      className={[
        'w-64 max-w-full rounded-2xl px-3.5 py-3',
        message.ephemeral
          ? 'border border-dashed border-hull-400 bg-hull-900'
          : mine
            ? 'bg-hull-700'
            : 'border border-hull-800 bg-hull-900',
      ].join(' ')}
    >
      <div className="flex items-start gap-2.5">
        <svg
          width="18"
          height="18"
          viewBox="0 0 18 18"
          fill="none"
          className="mt-0.5 shrink-0 text-hull-400"
          aria-hidden="true"
        >
          <path
            d="M10 2H5a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V6l-4-4Z"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
          <path
            d="M10 2v4h4"
            stroke="currentColor"
            strokeWidth="1.3"
            strokeLinejoin="round"
          />
        </svg>

        <div className="min-w-0 flex-1">
          <p className="truncate text-sm text-hull-50" title={message.body}>
            {message.body}
          </p>
          <p className="tabular mt-0.5 text-[11px] text-hull-500">
            {details ? formatSize(details.size) : ''}
            {moving && ` · ${Math.round((progress ?? 0) * 100)}%`}
          </p>
        </div>
      </div>

      {moving && (
        <div
          className="mt-2.5 h-0.5 overflow-hidden rounded-full bg-hull-800"
          role="progressbar"
          aria-valuenow={Math.round((progress ?? 0) * 100)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div
            className="h-full rounded-full bg-live transition-[width] duration-200"
            style={{ width: `${(progress ?? 0) * 100}%` }}
          />
        </div>
      )}

      {savable && (
        <button
          type="button"
          onClick={() => void save()}
          className="mt-2.5 w-full rounded-md border border-hull-700 px-2.5 py-1.5 text-xs text-hull-200 transition-colors hover:border-hull-600 hover:text-hull-50"
        >
          Save
        </button>
      )}

      {problem && (
        <p className="mt-2 text-[11px] leading-relaxed text-hull-400">{problem}</p>
      )}
    </div>
  )
}
