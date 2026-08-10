import { useEffect, useRef, useState } from 'react'
import jsQR from 'jsqr'

export interface QrScannerProps {
  onScan(value: string): void
  onCancel(): void
  /** Shown above the viewfinder so it is clear what to point at. */
  instruction: string
}

/**
 * Camera viewfinder that watches for a QR code.
 *
 * Uses the platform's BarcodeDetector where it exists — it is hardware-accelerated and
 * far better at odd angles — and falls back to decoding frames in JavaScript. Either
 * way the camera stops the moment a code is found or the view closes; leaving it
 * running would be both rude and a battery drain.
 */
export function QrScanner({ onScan, onCancel, instruction }: QrScannerProps) {
  const video = useRef<HTMLVideoElement>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let stream: MediaStream | undefined
    let frame = 0
    let stopped = false

    const stop = () => {
      stopped = true
      cancelAnimationFrame(frame)
      stream?.getTracks().forEach(track => track.stop())
    }

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          // The rear camera is the one pointed at the other device.
          video: { facingMode: 'environment' },
        })
      } catch {
        setProblem(
          'Tether cannot reach the camera. Allow camera access, or paste the code instead.',
        )
        return
      }

      if (stopped || !video.current) {
        stream.getTracks().forEach(track => track.stop())
        return
      }

      video.current.srcObject = stream
      await video.current.play().catch(() => {})

      const detector = await makeDetector()
      const canvas = document.createElement('canvas')
      const context = canvas.getContext('2d', { willReadFrequently: true })

      const scan = async () => {
        if (stopped || !video.current || !context) return

        const { videoWidth: width, videoHeight: height } = video.current
        if (width && height) {
          canvas.width = width
          canvas.height = height
          context.drawImage(video.current, 0, 0, width, height)

          const found = await detector(canvas, context)
          if (found) {
            stop()
            onScan(found)
            return
          }
        }

        frame = requestAnimationFrame(() => void scan())
      }

      frame = requestAnimationFrame(() => void scan())
    })()

    return stop
  }, [onScan])

  return (
    <div className="fixed inset-0 z-20 flex flex-col bg-hull-950">
      <div className="flex items-center justify-between px-4 py-3">
        <p className="text-sm text-hull-100">{instruction}</p>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-md border border-hull-700 px-2.5 py-1 text-xs text-hull-300 transition-colors hover:border-hull-600 hover:text-hull-100"
        >
          Cancel
        </button>
      </div>

      <div className="relative flex-1 overflow-hidden">
        <video
          ref={video}
          className="h-full w-full object-cover"
          playsInline
          muted
          aria-label="Camera viewfinder"
        />
        {/* A frame to aim with. Not decoration — it tells you how close to get. */}
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="h-56 w-56 rounded-2xl border-2 border-hull-50/70" />
        </div>
      </div>

      {problem && (
        <p
          role="alert"
          className="px-6 py-4 text-center text-sm leading-relaxed text-hull-300"
        >
          {problem}
        </p>
      )}
    </div>
  )
}

type Detect = (
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
) => Promise<string | null>

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<{ rawValue: string }[]>
}

/** Prefers the platform detector; falls back to decoding in JavaScript. */
async function makeDetector(): Promise<Detect> {
  const Native = (
    globalThis as unknown as {
      BarcodeDetector?: {
        new (options: { formats: string[] }): BarcodeDetectorLike
        getSupportedFormats?(): Promise<string[]>
      }
    }
  ).BarcodeDetector

  if (Native) {
    try {
      const formats = (await Native.getSupportedFormats?.()) ?? ['qr_code']
      if (formats.includes('qr_code')) {
        const detector = new Native({ formats: ['qr_code'] })
        return async canvas => (await detector.detect(canvas))[0]?.rawValue ?? null
      }
    } catch {
      // Fall through to the JavaScript decoder.
    }
  }

  return async (canvas, context) => {
    const image = context.getImageData(0, 0, canvas.width, canvas.height)
    return jsQR(image.data, image.width, image.height)?.data ?? null
  }
}
