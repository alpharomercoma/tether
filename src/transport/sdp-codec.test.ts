import { describe, expect, test } from 'vitest'
import { packSession, unpackSession } from './sdp-codec'

/** A real Chrome data-channel offer, captured from the browser. */
const OFFER = `v=0
o=- 6450495389080428885 2 IN IP4 127.0.0.1
s=-
t=0 0
a=group:BUNDLE 0
a=extmap-allow-mixed
a=msid-semantic: WMS
m=application 9 UDP/DTLS/SCTP webrtc-datachannel
c=IN IP4 0.0.0.0
a=candidate:3027622186 1 udp 2113937151 41033564-faeb-4840-99ac-6db8902eebeb.local 50820 typ host generation 0 network-cost 999
a=ice-ufrag:gpBW
a=ice-pwd:uSOiwyERLBwoNijw0paoTjNZ
a=ice-options:trickle
a=fingerprint:sha-256 6B:C9:95:92:1B:32:93:9E:F7:3A:C8:08:79:97:80:ED:0E:D6:39:E5:1A:B3:DC:69:8F:F3:A9:BC:F1:33:84:64
a=setup:actpass
a=mid:0
a=sctp-port:5000
a=max-message-size:262144
`

const line = (sdp: string, prefix: string) =>
  sdp.split(/\r?\n/).find(l => l.startsWith(prefix))

describe('packSession', () => {
  test('produces something a QR can carry comfortably', () => {
    const packed = packSession(OFFER, 'offer')

    // Gzipping the whole SDP came to 596 base64 chars, which needs a dense QR.
    // Keeping only the fields that cannot be reconstructed should beat that easily.
    expect(packed.length).toBeLessThan(220)
    expect(packed).toMatch(/^[A-Za-z0-9_-]+$/)
  })

  test('carries the fields WebRTC cannot reconstruct', () => {
    const { sdp } = unpackSession(packSession(OFFER, 'offer'))

    expect(line(sdp, 'a=ice-ufrag:')).toBe('a=ice-ufrag:gpBW')
    expect(line(sdp, 'a=ice-pwd:')).toBe('a=ice-pwd:uSOiwyERLBwoNijw0paoTjNZ')
    expect(line(sdp, 'a=fingerprint:')).toBe(
      'a=fingerprint:sha-256 6B:C9:95:92:1B:32:93:9E:F7:3A:C8:08:79:97:80:ED:0E:D6:39:E5:1A:B3:DC:69:8F:F3:A9:BC:F1:33:84:64',
    )
    expect(line(sdp, 'a=setup:')).toBe('a=setup:actpass')
  })

  test('carries the ICE candidate, address and port intact', () => {
    const { sdp } = unpackSession(packSession(OFFER, 'offer'))
    const candidate = line(sdp, 'a=candidate:')

    // Without the mDNS address and port there is nothing to connect to.
    expect(candidate).toContain('41033564-faeb-4840-99ac-6db8902eebeb.local')
    expect(candidate).toContain('50820')
    expect(candidate).toContain('typ host')
  })

  test('rebuilds an SDP with the structure WebRTC requires', () => {
    const { sdp } = unpackSession(packSession(OFFER, 'offer'))

    expect(sdp.startsWith('v=0')).toBe(true)
    expect(sdp).toContain('m=application 9 UDP/DTLS/SCTP webrtc-datachannel')
    expect(sdp).toContain('a=sctp-port:5000')
    expect(sdp).toContain('a=mid:0')
    expect(sdp).toContain('a=group:BUNDLE 0')
  })

  test('remembers whether it was an offer or an answer', () => {
    expect(unpackSession(packSession(OFFER, 'offer')).role).toBe('offer')
    expect(unpackSession(packSession(OFFER, 'answer')).role).toBe('answer')
  })

  test('handles plain IPv4 candidates as well as mDNS ones', () => {
    const withIp = OFFER.replace(
      '41033564-faeb-4840-99ac-6db8902eebeb.local',
      '192.168.1.42',
    )

    const { sdp } = unpackSession(packSession(withIp, 'offer'))

    expect(line(sdp, 'a=candidate:')).toContain('192.168.1.42')
  })

  test('survives several candidates', () => {
    const extra =
      'a=candidate:1 1 udp 2113937150 192.168.1.42 50821 typ host generation 0\n'
    const { sdp } = unpackSession(
      packSession(OFFER.replace('a=ice-ufrag:', extra + 'a=ice-ufrag:'), 'offer'),
    )

    const candidates = sdp.split(/\r?\n/).filter(l => l.startsWith('a=candidate:'))
    expect(candidates).toHaveLength(2)
  })

  test('refuses a code that is not a session', () => {
    expect(() => unpackSession('not-a-session')).toThrow()
  })

  test('refuses an SDP with no fingerprint rather than making one up', () => {
    const broken = OFFER.split('\n')
      .filter(l => !l.startsWith('a=fingerprint:'))
      .join('\n')

    expect(() => packSession(broken, 'offer')).toThrow(/fingerprint/i)
  })
})
