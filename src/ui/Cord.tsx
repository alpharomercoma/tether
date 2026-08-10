import { useEffect, useRef, useState } from 'react'
import type { LinkState } from '../transport/link'

/**
 * The tether, drawn.
 *
 * A cord hangs slack when there is no connection, pulls taut when there is, and carries
 * a travelling pulse while bytes are moving. This is the app's only use of colour, and
 * it is the honest answer to the question the whole product turns on: is this thing
 * actually connected? A slack cord cannot be misread the way a grey dot can.
 */

/** How far the midpoint sags, in SVG units, for each state. */
const SAG: Record<LinkState, number> = {
  connected: 0,
  connecting: 14,
  disconnected: 30,
}

const STROKE: Record<LinkState, string> = {
  connected: 'var(--color-live)',
  connecting: 'var(--color-waiting)',
  disconnected: 'var(--color-down)',
}

export interface CordProps {
  state: LinkState
  /** True while a transfer is in flight; sends a pulse along the cord. */
  busy?: boolean
  /** Rendered width in SVG units. Height follows from the deepest sag. */
  width?: number
  className?: string
}

export function Cord({ state, busy = false, width = 180, className }: CordProps) {
  const sag = useSag(SAG[state])
  const height = SAG.disconnected + 24
  const y = 12
  const endpoint = 7

  // A quadratic curve whose control point is pulled to twice the sag, so the midpoint
  // of the drawn curve lands exactly at `sag`.
  const path = `M ${endpoint} ${y} Q ${width / 2} ${y + sag * 2} ${width - endpoint} ${y}`

  return (
    <svg
      className={className}
      viewBox={`0 0 ${width} ${height}`}
      width={width}
      height={height}
      fill="none"
      aria-hidden="true"
    >
      <path d={path} stroke={STROKE[state]} strokeWidth={2} strokeLinecap="round" />

      {busy && (
        <path
          d={path}
          stroke="var(--color-live)"
          strokeWidth={4}
          strokeLinecap="round"
          strokeDasharray="10 190"
          className="cord-pulse"
          opacity={0.9}
        />
      )}

      {/* Sending end is filled, receiving end is open — the same asymmetry as the icon. */}
      <circle cx={endpoint} cy={y} r={5} fill={STROKE[state]} />
      <circle
        cx={width - endpoint}
        cy={y}
        r={4}
        stroke={STROKE[state]}
        strokeWidth={2}
        fill="var(--color-hull-950)"
      />
    </svg>
  )
}

/**
 * Eases the sag toward its target with a critically damped spring, so the cord snaps
 * taut rather than sliding linearly. Honours reduced-motion by jumping straight there.
 */
function useSag(target: number): number {
  const [sag, setSag] = useState(target)
  const frame = useRef(0)
  const velocity = useRef(0)
  const current = useRef(target)

  useEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduced) {
      current.current = target
      setSag(target)
      return
    }

    const stiffness = 170
    const damping = 22
    let last = performance.now()

    const step = (now: number) => {
      const dt = Math.min((now - last) / 1000, 1 / 30)
      last = now

      const force = (target - current.current) * stiffness - velocity.current * damping
      velocity.current += force * dt
      current.current += velocity.current * dt

      if (Math.abs(target - current.current) < 0.05 && Math.abs(velocity.current) < 0.05) {
        current.current = target
        velocity.current = 0
        setSag(target)
        return
      }

      setSag(current.current)
      frame.current = requestAnimationFrame(step)
    }

    frame.current = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frame.current)
  }, [target])

  return sag
}
