import { useEffect, useRef } from 'react'
import { ClipBubble } from './ClipBubble'
import { FileBubble } from './FileBubble'
import type { Message } from '../store/history'

export interface MessageListProps {
  messages: Message[]
  selfId: string
  /** Live transfer progress by message id. */
  transfers: Record<string, number>
  /** Bytes of not-saved files received this session, by message id. */
  ephemeralBlobs: Map<string, Blob>
  /** Drops a not-saved message from the screen now rather than at close. */
  onForget(id: string): void
}

export function MessageList({
  messages,
  selfId,
  transfers,
  ephemeralBlobs,
  onForget,
}: MessageListProps) {
  const bottom = useRef<HTMLDivElement>(null)

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: 'end' })
  }, [messages.length])

  if (!messages.length) {
    return (
      <div className="flex flex-1 items-center justify-center px-8">
        <p className="max-w-xs text-center text-sm leading-relaxed text-hull-500">
          Nothing here yet. Anything you send stays on these two devices.
        </p>
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto overscroll-contain">
      <ol className="mx-auto flex w-full max-w-2xl flex-col gap-1.5 px-4 py-4">
        {messages.map((message, index) => (
          <Bubble
            key={message.id}
            message={message}
            mine={message.deviceId === selfId}
            grouped={continues(messages[index - 1], message)}
            // A timestamp on every line is noise. Show one where it says something:
            // at the end of a run, or before a gap in the conversation.
            showTime={!continues(message, messages[index + 1])}
            progress={transfers[message.id]}
            ephemeralBlob={ephemeralBlobs.get(message.id)}
            onForget={onForget}
          />
        ))}
      </ol>
      <div ref={bottom} />
    </div>
  )
}

const GROUPING_WINDOW_MS = 5 * 60 * 1000

/** True when `next` belongs to the same run as `previous`. */
function continues(previous: Message | undefined, next: Message | undefined): boolean {
  if (!previous || !next) return false
  return (
    previous.deviceId === next.deviceId &&
    next.sentAt - previous.sentAt < GROUPING_WINDOW_MS
  )
}

function Bubble({
  message,
  mine,
  grouped,
  showTime,
  progress,
  ephemeralBlob,
  onForget,
}: {
  message: Message
  mine: boolean
  grouped: boolean
  showTime: boolean
  progress?: number
  ephemeralBlob?: Blob
  onForget(id: string): void
}) {
  return (
    <li
      className={[
        'flex max-w-[82%] flex-col',
        mine ? 'self-end items-end' : 'self-start items-start',
        grouped ? 'mt-0' : 'mt-2.5',
      ].join(' ')}
    >
      {message.kind === 'file' ? (
        <FileBubble
          message={message}
          mine={mine}
          progress={progress}
          ephemeralBlob={ephemeralBlob}
        />
      ) : message.kind === 'clip' ? (
        <ClipBubble message={message} mine={mine} />
      ) : (
        <div
          className={[
            'rounded-2xl px-3.5 py-2 text-[15px] leading-snug wrap-anywhere',
            // Dashed says impermanent without spending colour, which belongs to link
            // state alone.
            message.ephemeral
              ? 'border border-dashed border-hull-400 bg-hull-900 text-hull-50'
              : mine
                ? 'bg-hull-700 text-hull-50'
                : 'border border-hull-800 bg-hull-900 text-hull-100',
          ].join(' ')}
        >
          {message.body}
        </div>
      )}

      {message.ephemeral && (
        <p className="mt-1 flex items-center gap-2 px-1 text-[10px] text-hull-500">
          Not saved
          <button
            type="button"
            onClick={() => onForget(message.id)}
            className="underline underline-offset-2 transition-colors hover:text-hull-100"
          >
            Clear now
          </button>
        </p>
      )}
      {showTime && (
        <time
          dateTime={new Date(message.sentAt).toISOString()}
          className="tabular mt-1 px-1 text-[10px] text-hull-600"
        >
          {new Date(message.sentAt).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
          })}
        </time>
      )}
    </li>
  )
}
