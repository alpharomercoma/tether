/**
 * A first guess at what to call this device, so pairing does not open with a form.
 *
 * Deliberately coarse: the user agent is unreliable and this is only a label. Anything
 * that matters — identity, trust — comes from the key, never from this string.
 */
export function defaultDeviceName(): string {
  const agent = navigator.userAgent

  if (/iPhone/.test(agent)) return 'iPhone'
  if (/iPad/.test(agent)) return 'iPad'
  if (/Android/.test(agent)) return 'Android phone'
  if (/Macintosh|Mac OS X/.test(agent)) return 'Mac'
  if (/Windows/.test(agent)) return 'Windows PC'
  if (/Linux/.test(agent)) return 'Linux machine'

  return 'This device'
}
