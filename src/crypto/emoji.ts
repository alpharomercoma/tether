/**
 * The safety-code alphabet.
 *
 * Exactly 64 glyphs, so each contributes 6 bits and a five-glyph code carries 30 bits —
 * roughly one in a billion odds for an attacker who only gets one attempt at matching
 * it. Chosen to be visually distinct, easy to say out loud, and free of skin-tone or
 * ZWJ sequences that render inconsistently across platforms.
 */
export const SAFETY_ALPHABET = [
  '🐶', '🐱', '🦁', '🐯', '🐷', '🐮', '🐸', '🐵',
  '🐔', '🐧', '🦆', '🦉', '🦋', '🐝', '🐢', '🐬',
  '🐳', '🐙', '🦀', '🐡', '🌵', '🌲', '🍀', '🌻',
  '🌹', '🍁', '🍄', '🌙', '⭐', '🔥', '🌊', '⛄',
  '🍎', '🍌', '🍇', '🍓', '🍑', '🍒', '🥑', '🌽',
  '🥕', '🍕', '🍔', '🍟', '🍿', '🍩', '🎂', '☕',
  '🚗', '🚕', '🚌', '🚲', '✈️', '🚀', '⛵', '🚁',
  '⚽', '🏀', '🎾', '🎸', '🎺', '🎨', '🎯', '🎁',
] as const

if (SAFETY_ALPHABET.length !== 64) {
  throw new Error(`safety alphabet must hold 64 glyphs, found ${SAFETY_ALPHABET.length}`)
}
