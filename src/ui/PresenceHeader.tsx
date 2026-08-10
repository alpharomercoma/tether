import { useEffect, useState } from 'react'
import { Cord } from './Cord'
import type { LinkState } from '../transport/link'

export interface PresenceHeaderProps {
  selfName: string
  peerName: string
  state: LinkState
  rtt: number | null
  lastSeenAt: number
  busy: boolean
  onOpenSettings(): void
}

/**
 * Says exactly what is true and nothing more.
 *
 * A browser tab cannot be a background daemon: the moment the phone is locked or
 * switched away from, the connection dies. So this never reports reachability from the
 * existence of a pairing — only from a live link — and when there is no link it says
 * when the device was last actually seen.
 */
export function PresenceHeader({
  selfName,
  peerName,
  state,
  rtt,
  lastSeenAt,
  busy,
  onOpenSettings,
}: PresenceHeaderProps) {
  const description = useDescription(state, rtt, lastSeenAt)

  return (
    <header className="border-b border-hull-850 bg-hull-950/80 backdrop-blur">
      <div className="mx-auto flex w-full max-w-2xl items-center gap-3 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center justify-center gap-3">
          <span className="min-w-0 flex-1 truncate text-right text-xs text-hull-400">
            {selfName}
          </span>
          <Cord state={state} busy={busy} width={104} />
          <span className="min-w-0 flex-1 truncate text-xs text-hull-100">{peerName}</span>
        </div>

        <button
          type="button"
          onClick={onOpenSettings}
          aria-label="Settings"
          className="shrink-0 rounded-md p-1.5 text-hull-500 transition-colors hover:text-hull-100"
        >
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden="true">
            <circle cx="9" cy="4" r="1.5" fill="currentColor" />
            <circle cx="9" cy="9" r="1.5" fill="currentColor" />
            <circle cx="9" cy="14" r="1.5" fill="currentColor" />
          </svg>
        </button>
      </div>

      <p className="tabular pb-2.5 text-center text-[11px] text-hull-500">
        {description}
      </p>
    </header>
  )
}

/** Re-reads the clock while disconnected, so "last seen 2 min ago" keeps up. */
function useDescription(state: LinkState, rtt: number | null, lastSeenAt: number): string {
  const [, tick] = useState(0)

  useEffect(() => {
    if (state === 'connected') return
    const timer = setInterval(() => tick(n => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [state])

  return describe(state, rtt, lastSeenAt)
}

function describe(state: LinkState, rtt: number | null, lastSeenAt: number): string {
  if (state === 'connected') return rtt === null ? 'connected' : `${rtt} ms · direct`
  if (state === 'connecting') return 'looking for the other device'
  return lastSeenAt ? `last seen ${relative(lastSeenAt)}` : 'not connected yet'
}

function relative(timestamp: number): string {
  const seconds = Math.round((Date.now() - timestamp) / 1000)
  if (seconds < 60) return 'just now'

  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`

  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`

  return `${Math.round(hours / 24)} d ago`
}
