import { describe, expect, test } from 'vitest'
import { derivePairing, exportPublicKey, fingerprint, generateDeviceKeys } from './pairing'
import { open, seal } from './seal'

/** Simulates two devices meeting: each generates keys, then derives from the other's. */
async function pairTwoDevices() {
  const mac = await generateDeviceKeys()
  const phone = await generateDeviceKeys()

  const macView = await derivePairing(
    mac.privateKey,
    await exportPublicKey(phone.publicKey),
  )
  const phoneView = await derivePairing(
    phone.privateKey,
    await exportPublicKey(mac.publicKey),
  )

  return { mac, phone, macView, phoneView }
}

describe('derivePairing', () => {
  test('both devices derive the same room id from each other public keys', async () => {
    const { macView, phoneView } = await pairTwoDevices()

    expect(macView.roomId).toBe(phoneView.roomId)
    expect(macView.roomId).toMatch(/^[0-9a-f]{32}$/)
  })

  test('both devices derive the same relay password, distinct from the room id', async () => {
    const { macView, phoneView } = await pairTwoDevices()

    expect(macView.relayPassword).toMatch(/^[0-9a-f]{64}$/)
    expect(macView.relayPassword).toBe(phoneView.relayPassword)
    // The room id travels in the clear; reusing it as the password would hand the
    // relay the key to the SDP it is carrying.
    expect(macView.relayPassword).not.toBe(macView.roomId)
  })

  test('shows a five-emoji safety code that matches on both devices', async () => {
    const { macView, phoneView } = await pairTwoDevices()

    expect(macView.safetyCode).toHaveLength(5)
    expect(macView.safetyCode.join('')).not.toBe('')
    expect(macView.safetyCode).toEqual(phoneView.safetyCode)
  })

  test('an unrelated pairing derives different secrets', async () => {
    const a = await pairTwoDevices()
    const b = await pairTwoDevices()

    expect(a.macView.roomId).not.toBe(b.macView.roomId)
    expect(a.macView.relayPassword).not.toBe(b.macView.relayPassword)
    // Five emoji from a 64-glyph alphabet is ~30 bits, so a collision here is about
    // one in a billion — a repeated run means the code is not keyed by the secret.
    expect(a.macView.safetyCode).not.toEqual(b.macView.safetyCode)
  })

  test('an eavesdropper who swaps in their own key gets a different safety code', async () => {
    // The attack the emoji check exists to catch: a relay that substitutes its own
    // public key so it sits in the middle of both halves of the connection.
    const mac = await generateDeviceKeys()
    const phone = await generateDeviceKeys()
    const attacker = await generateDeviceKeys()

    const honest = await derivePairing(
      mac.privateKey,
      await exportPublicKey(phone.publicKey),
    )
    const attacked = await derivePairing(
      mac.privateKey,
      await exportPublicKey(attacker.publicKey),
    )

    expect(attacked.safetyCode).not.toEqual(honest.safetyCode)
  })

  test('fingerprints are stable per key and differ between keys', async () => {
    const mac = await generateDeviceKeys()
    const phone = await generateDeviceKeys()
    const macKey = await exportPublicKey(mac.publicKey)

    expect(await fingerprint(macKey)).toBe(await fingerprint(macKey))
    expect(await fingerprint(macKey)).toMatch(/^[0-9a-f]{16}$/)
    expect(await fingerprint(macKey)).not.toBe(
      await fingerprint(await exportPublicKey(phone.publicKey)),
    )
  })

  test('what one device seals with the content key, the other opens', async () => {
    const { macView, phoneView } = await pairTwoDevices()

    const sealed = await seal(macView.contentKey, new TextEncoder().encode('ping'))

    expect(new TextDecoder().decode(await open(phoneView.contentKey, sealed))).toBe('ping')
  })
})
