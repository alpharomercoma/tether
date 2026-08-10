import { useMemo } from 'react'
import QRCode from 'qrcode'

export interface QrCodeProps {
  /** The text to encode. */
  value: string
  size?: number
  className?: string
}

const QUIET_ZONE = 2

/**
 * Renders a QR as an inline SVG, drawn from the module matrix rather than injected as
 * markup — nothing here goes near `innerHTML`.
 *
 * Deliberately high contrast and quiet-zoned: this gets scanned across a desk, often by
 * a phone camera at an angle, and a stylish low-contrast code is a code that does not
 * scan. Colour discipline still holds — a QR is black and white, not an accent.
 *
 * It stays dark-on-white in both themes, because scanners cope badly with inverted
 * codes. The border is what gives it an edge against a light page, where its own white
 * would otherwise dissolve into the background.
 */
export function QrCode({ value, size = 240, className }: QrCodeProps) {
  const drawing = useMemo(() => toPath(value), [value])

  if (!drawing) {
    return (
      <p className="text-sm text-hull-400">
        This code is too long to show as a QR. Copy it across instead.
      </p>
    )
  }

  return (
    <svg
      className={['rounded-xl border border-hull-800', className].join(' ')}
      width={size}
      height={size}
      viewBox={`0 0 ${drawing.extent} ${drawing.extent}`}
      shapeRendering="crispEdges"
      // Decorative: the same string is always on screen as selectable text too.
      aria-hidden="true"
    >
      <rect width={drawing.extent} height={drawing.extent} fill="#ffffff" />
      <path d={drawing.path} fill="#0a0c10" />
    </svg>
  )
}

/** Builds one path covering every dark module, plus the surrounding quiet zone. */
function toPath(value: string): { path: string; extent: number } | null {
  try {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' })
    const parts: string[] = []

    for (let row = 0; row < modules.size; row++) {
      for (let column = 0; column < modules.size; column++) {
        if (!modules.data[row * modules.size + column]) continue
        parts.push(`M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`)
      }
    }

    return { path: parts.join(''), extent: modules.size + QUIET_ZONE * 2 }
  } catch {
    // Thrown when the value exceeds what any QR version can hold.
    return null
  }
}
