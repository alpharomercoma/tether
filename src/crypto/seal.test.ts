import { describe, expect, test } from 'vitest'
import { open, seal } from './seal'

const bytes = (s: string) => new TextEncoder().encode(s)
const text = (b: Uint8Array) => new TextDecoder().decode(b)

async function aKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
}

describe('seal / open', () => {
  test('open returns exactly what seal was given', async () => {
    const key = await aKey()

    const sealed = await seal(key, bytes('meet me at the usual place'))

    expect(text(await open(key, sealed))).toBe('meet me at the usual place')
  })

  test('sealing the same bytes twice produces different ciphertext', async () => {
    const key = await aKey()
    const plaintext = bytes('same every time')

    const first = await seal(key, plaintext)
    const second = await seal(key, plaintext)

    // A repeated nonce under AES-GCM leaks the XOR of the two plaintexts, so this is
    // a correctness requirement rather than a nicety.
    expect(Array.from(first)).not.toEqual(Array.from(second))
  })

  test('open rejects a message whose ciphertext was altered', async () => {
    const key = await aKey()
    const sealed = await seal(key, bytes('transfer approved'))

    sealed[sealed.length - 1] ^= 0x01

    await expect(open(key, sealed)).rejects.toThrow()
  })

  test('open rejects a message sealed under a different key', async () => {
    const sealed = await seal(await aKey(), bytes('not for you'))

    await expect(open(await aKey(), sealed)).rejects.toThrow()
  })

  test('open rejects a message too short to carry a nonce', async () => {
    await expect(open(await aKey(), new Uint8Array(4))).rejects.toThrow()
  })
})
