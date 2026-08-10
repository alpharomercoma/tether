/**
 * Squeezing a WebRTC session description down to something a QR code can carry.
 *
 * Almost every line of a data-channel SDP is boilerplate that both sides already know.
 * Only four things genuinely vary: the ICE credentials, the DTLS fingerprint, the setup
 * role, and the candidates. Keeping just those and rebuilding the rest from a template
 * takes a 587-byte offer down to roughly 150 characters.
 *
 * Compression is not an alternative here: an SDP is mostly random hex, so gzipping the
 * whole thing measured *worse* than this once base64 was applied.
 */
import { alloc, decode, encode, type Bytes } from '../bytes'

const VERSION = 1

export type SessionRole = 'offer' | 'answer'

const SETUP_ROLES = ['actpass', 'active', 'passive'] as const
type Setup = (typeof SETUP_ROLES)[number]

/** How a candidate's address is stored, so the common cases stay compact. */
const ADDRESS_MDNS = 0
const ADDRESS_IPV4 = 1
const ADDRESS_TEXT = 2

interface Candidate {
  priority: number
  address: string
  port: number
}

/** Reduces `sdp` to a base64url string. Throws if it is missing something essential. */
export function packSession(sdp: string, role: SessionRole): string {
  const lines = sdp.split(/\r?\n/)
  const value = (prefix: string) =>
    lines
      .find(line => line.startsWith(prefix))
      ?.slice(prefix.length)
      .trim()

  const ufrag = value('a=ice-ufrag:')
  const pwd = value('a=ice-pwd:')
  const fingerprint = value('a=fingerprint:sha-256 ')
  const setup = (value('a=setup:') ?? 'actpass') as Setup

  if (!ufrag || !pwd) throw new Error('session description has no ICE credentials')
  if (!fingerprint) throw new Error('session description has no sha-256 fingerprint')

  const candidates = lines
    .filter(line => line.startsWith('a=candidate:'))
    .map(parseCandidate)
    .filter((candidate): candidate is Candidate => candidate !== null)

  const writer = new Writer()
  writer.byte(VERSION)
  writer.byte(role === 'offer' ? 0 : 1)
  writer.byte(Math.max(0, SETUP_ROLES.indexOf(setup)))
  writer.text(ufrag)
  writer.text(pwd)
  writer.raw(fromHexPairs(fingerprint))
  writer.byte(candidates.length)

  for (const candidate of candidates) {
    writer.uint32(candidate.priority)
    writer.uint16(candidate.port)
    writer.address(candidate.address)
  }

  return toBase64Url(writer.done())
}

/** Rebuilds a full session description from {@link packSession}'s output. */
export function unpackSession(code: string): { sdp: string; role: SessionRole } {
  const reader = new Reader(fromBase64Url(code.trim()))

  if (reader.byte() !== VERSION)
    throw new Error('this pairing code uses a different version')

  const role: SessionRole = reader.byte() === 0 ? 'offer' : 'answer'
  const setup = SETUP_ROLES[reader.byte()] ?? 'actpass'
  const ufrag = reader.text()
  const pwd = reader.text()
  const fingerprint = toHexPairs(reader.raw(32))
  const count = reader.byte()

  const candidates: string[] = []
  for (let index = 0; index < count; index++) {
    const priority = reader.uint32()
    const port = reader.uint16()
    const address = reader.address()
    // Foundation and component are free to choose; only the tuple has to be right.
    candidates.push(
      `a=candidate:${index + 1} 1 udp ${priority} ${address} ${port} typ host generation 0`,
    )
  }

  const sdp = [
    'v=0',
    'o=- 0 2 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'a=extmap-allow-mixed',
    'a=msid-semantic: WMS',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    ...candidates,
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${fingerprint}`,
    `a=setup:${setup}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    '',
  ].join('\r\n')

  return { sdp, role }
}

/** `a=candidate:<foundation> <component> <protocol> <priority> <address> <port> typ host …` */
function parseCandidate(line: string): Candidate | null {
  const parts = line.slice('a=candidate:'.length).split(' ')
  const [, , protocol, priority, address, port, , type] = parts

  // Only UDP host candidates are useful on one LAN, which is all this path targets.
  if (protocol?.toLowerCase() !== 'udp' || type !== 'host') return null
  if (!address || !port) return null

  return { priority: Number(priority) || 0, address, port: Number(port) }
}

const MDNS =
  /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})\.local$/i
const IPV4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/

class Writer {
  private parts: Bytes[] = []

  byte(value: number) {
    const out = alloc(1)
    out[0] = value & 0xff
    this.parts.push(out)
  }

  uint16(value: number) {
    const out = alloc(2)
    new DataView(out.buffer).setUint16(0, value)
    this.parts.push(out)
  }

  uint32(value: number) {
    const out = alloc(4)
    new DataView(out.buffer).setUint32(0, value >>> 0)
    this.parts.push(out)
  }

  raw(bytes: Bytes) {
    this.parts.push(bytes)
  }

  text(value: string) {
    const bytes = encode(value)
    this.byte(bytes.length)
    this.parts.push(bytes)
  }

  /**
   * mDNS names and IPv4 addresses cover every candidate seen on a LAN, and both pack
   * far smaller as raw bytes than as text.
   */
  address(value: string) {
    const mdns = MDNS.exec(value)
    if (mdns) {
      this.byte(ADDRESS_MDNS)
      this.raw(fromHexPairs(mdns.slice(1).join('')))
      return
    }

    const ipv4 = IPV4.exec(value)
    if (ipv4) {
      this.byte(ADDRESS_IPV4)
      const out = alloc(4)
      ipv4.slice(1).forEach((octet, index) => (out[index] = Number(octet)))
      this.raw(out)
      return
    }

    this.byte(ADDRESS_TEXT)
    this.text(value)
  }

  done(): Bytes {
    const total = this.parts.reduce((n, part) => n + part.length, 0)
    const out = alloc(total)
    let offset = 0
    for (const part of this.parts) {
      out.set(part, offset)
      offset += part.length
    }
    return out
  }
}

class Reader {
  private offset = 0
  private readonly bytes: Bytes

  constructor(bytes: Bytes) {
    this.bytes = bytes
  }

  private take(length: number): Bytes {
    if (this.offset + length > this.bytes.length) {
      throw new Error('this pairing code is incomplete')
    }
    const slice = this.bytes.slice(this.offset, this.offset + length) as Bytes
    this.offset += length
    return slice
  }

  byte(): number {
    return this.take(1)[0]
  }

  uint16(): number {
    return new DataView(this.take(2).buffer).getUint16(0)
  }

  uint32(): number {
    return new DataView(this.take(4).buffer).getUint32(0)
  }

  raw(length: number): Bytes {
    return this.take(length)
  }

  text(): string {
    return decode(this.take(this.byte()))
  }

  address(): string {
    const kind = this.byte()

    if (kind === ADDRESS_MDNS) {
      const hex = toHex(this.take(16))
      return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}.local`
    }

    if (kind === ADDRESS_IPV4) return Array.from(this.take(4)).join('.')

    return this.text()
  }
}

const toHex = (bytes: Bytes) =>
  Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')

/** `6B:C9:95:…` to raw bytes. */
function fromHexPairs(text: string): Bytes {
  const hex = text.replaceAll(':', '')
  const out = alloc(hex.length / 2)
  for (let index = 0; index < out.length; index++) {
    out[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  return out
}

/** Raw bytes back to the colon-separated uppercase hex an SDP expects. */
function toHexPairs(bytes: Bytes): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0').toUpperCase()).join(
    ':',
  )
}

function toBase64Url(bytes: Bytes): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')
}

function fromBase64Url(text: string): Bytes {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new Error('that is not a pairing code')

  const binary = atob(text.replaceAll('-', '+').replaceAll('_', '/'))
  const out = alloc(binary.length)
  for (let index = 0; index < binary.length; index++) out[index] = binary.charCodeAt(index)
  return out
}
