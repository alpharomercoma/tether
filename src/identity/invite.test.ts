import { describe, expect, test } from 'vitest'
import { decodeInvite, encodeInvite, joinOfflineCode, splitOfflineCode } from './invite'
import { exportPublicKey, generateDeviceKeys } from '../crypto/pairing'

async function aPublicKey() {
  return exportPublicKey((await generateDeviceKeys()).publicKey)
}

describe('invite codec', () => {
  test('carries the public key and device name through a round trip', async () => {
    const publicKey = await aPublicKey()

    const decoded = decodeInvite(encodeInvite({ publicKey, name: "Alpha's phone" }))

    expect(Array.from(decoded.publicKey)).toEqual(Array.from(publicKey))
    expect(decoded.name).toBe("Alpha's phone")
  })

  test('survives names outside ASCII', async () => {
    const decoded = decodeInvite(
      encodeInvite({ publicKey: await aPublicKey(), name: '📱 phone' }),
    )

    expect(decoded.name).toBe('📱 phone')
  })

  test('encodes to text a QR code can carry', async () => {
    const invite = encodeInvite({ publicKey: await aPublicKey(), name: 'MacBook' })

    // Alphanumeric-safe and small: a v40 QR holds ~2900 bytes, so this leaves room
    // to spare even before the scanner has to work at it.
    expect(invite).toMatch(/^[A-Za-z0-9_-]+$/)
    expect(invite.length).toBeLessThan(200)
  })

  test('rejects text that is not an invite', () => {
    expect(() => decodeInvite('hello')).toThrow()
  })

  test('an offline code carries both halves and splits back apart', async () => {
    const invite = encodeInvite({ publicKey: await aPublicKey(), name: 'Mac' })

    const split = splitOfflineCode(joinOfflineCode(invite, 'SESSIONCODE'))

    expect(split.invite).toBe(invite)
    expect(split.sessionCode).toBe('SESSIONCODE')
    expect(decodeInvite(split.invite).name).toBe('Mac')
  })

  test('rejects an offline code missing one of its halves', () => {
    expect(() => splitOfflineCode('onlyonepart')).toThrow()
  })

  test('rejects an invite whose key is the wrong length', async () => {
    const truncated = encodeInvite({ publicKey: await aPublicKey(), name: 'x' }).slice(
      0,
      20,
    )

    expect(() => decodeInvite(truncated)).toThrow()
  })

  test('rejects a version it does not understand', async () => {
    const invite = decodeInvite(encodeInvite({ publicKey: await aPublicKey(), name: 'x' }))

    // Guards against a future format being silently misread as this one.
    expect(() => decodeInvite(encodeInvite({ ...invite, version: 99 }))).toThrow(/version/i)
  })
})
