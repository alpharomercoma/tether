export interface SafetyCheckProps {
  safetyCode: string[]
  peerName: string
  onConfirm(): Promise<void>
  onCancel(): void
}

/**
 * The trust moment, given the whole screen and nothing else.
 *
 * Everything else in Tether can be recovered from if it goes wrong. This cannot: if the
 * codes differ and you confirm anyway, someone is sitting between the two devices for
 * as long as the pairing lasts. So the screen holds one question and two answers.
 */
export function SafetyCheck({
  safetyCode,
  peerName,
  onConfirm,
  onCancel,
}: SafetyCheckProps) {
  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-lg flex-col justify-center gap-12 px-6 py-10 text-center">
        <div className="space-y-3">
          <h1 className="display text-2xl font-semibold text-hull-50">
            Do these match on both screens?
          </h1>
          <p className="text-sm leading-relaxed text-hull-300">
            Look at {peerName} now. If the two rows differ, someone is between your devices.
          </p>
        </div>

        <p
          className="flex justify-center gap-3 text-4xl sm:gap-5 sm:text-5xl"
          aria-label={`Safety code: ${safetyCode.join(', ')}`}
        >
          {safetyCode.map((glyph, index) => (
            <span key={index} role="presentation">
              {glyph}
            </span>
          ))}
        </p>

        <div className="space-y-3">
          <button
            type="button"
            onClick={() => void onConfirm()}
            className="w-full rounded-lg bg-hull-100 px-4 py-2.5 text-sm font-medium text-hull-950"
          >
            They match
          </button>
          <button
            type="button"
            onClick={onCancel}
            className="w-full rounded-lg border border-hull-700 px-4 py-2.5 text-sm text-hull-300 transition-colors hover:border-hull-600 hover:text-hull-100"
          >
            They're different — stop
          </button>
        </div>
      </div>
    </main>
  )
}
