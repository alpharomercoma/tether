/**
 * The pairing payload one device shows and the other reads.
 *
 * The same string works whether it is scanned from a QR code or pasted by hand, so the
 * camera is a convenience rather than a requirement. Kept compact and base64url so it
 * fits comfortably inside a single QR code without the scanner having to strain.
 *
 * Layout: `[version][key length][public key][utf-8 name]`
 */
import { alloc, concat, decode, encode, type Bytes } from '../bytes'

const VERSION = 1
const PUBLIC_KEY_BYTES = 65

export interface Invite {
  publicKey: Bytes
  name: string
  version?: number
}

export function encodeInvite({ publicKey, name, version = VERSION }: Invite): string {
  const header = alloc(2)
  header[0] = version
  header[1] = publicKey.length

  return toBase64Url(concat(header, publicKey, encode(name)))
}

/** Throws with a reason a person can act on, since this is a hand-driven step. */
export function decodeInvite(text: string): Required<Invite> {
  let raw: Bytes
  try {
    raw = fromBase64Url(text.trim())
  } catch {
    throw new Error('That does not look like a pairing code.')
  }

  if (raw.length < 2) throw new Error('That pairing code is incomplete.')

  const version = raw[0]
  if (version !== VERSION) {
    throw new Error(
      `This pairing code uses version ${version}; this app speaks version ${VERSION}.`,
    )
  }

  const keyLength = raw[1]
  if (keyLength !== PUBLIC_KEY_BYTES || raw.length < 2 + keyLength) {
    throw new Error('That pairing code is incomplete.')
  }

  return {
    version,
    publicKey: raw.slice(2, 2 + keyLength) as Bytes,
    name: decode(raw.slice(2 + keyLength) as Bytes),
  }
}

/**
 * The offline flow needs both halves in one code: who you are, and how to reach you.
 * Sending them as separate scans would double the number of times two people have to
 * point phones at each other. A dot is outside the base64url alphabet, so it separates
 * the two unambiguously.
 */
export function joinOfflineCode(invite: string, sessionCode: string): string {
  return `${invite}.${sessionCode}`
}

/** Splits {@link joinOfflineCode}. Throws if the code is not in that form. */
export function splitOfflineCode(code: string): { invite: string; sessionCode: string } {
  const [invite, sessionCode, ...rest] = code.trim().split('.')

  if (!invite || !sessionCode || rest.length) {
    throw new Error('That is not an offline pairing code.')
  }

  return { invite, sessionCode }
}

/** base64url — no padding, and safe inside a URL or a QR alphanumeric run. */
function toBase64Url(bytes: Bytes): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function fromBase64Url(text: string): Bytes {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('not base64url')

  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  const out = alloc(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}
