import { beforeEach, describe, expect, test } from 'vitest'
import {
  DB_NAME,
  forgetPeer,
  listPeers,
  loadDeviceName,
  loadOrCreateDeviceKeys,
  rememberPeer,
  saveDeviceName,
} from './store'
import { derivePairing, exportPublicKey, generateDeviceKeys } from '../crypto/pairing'

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase(DB_NAME)
    request.onsuccess = () => resolve()
    request.onerror = () => reject(request.error)
    request.onblocked = () => resolve()
  })
})

describe('loadOrCreateDeviceKeys', () => {
  test('returns the same identity on a later visit', async () => {
    const first = await loadOrCreateDeviceKeys()
    const second = await loadOrCreateDeviceKeys()

    // Same identity means the same public point, not merely a truthy key object.
    expect(Array.from(await exportPublicKey(second.publicKey))).toEqual(
      Array.from(await exportPublicKey(first.publicKey)),
    )
  })

  test('the key recovered from storage is still usable for key agreement', async () => {
    const mac = await loadOrCreateDeviceKeys()
    const phone = await generateDeviceKeys()
    const expected = await derivePairing(
      mac.privateKey,
      await exportPublicKey(phone.publicKey),
    )

    // Second call reads the key back out of IndexedDB rather than returning the one
    // just generated — that round trip is the thing worth proving.
    const reloaded = await loadOrCreateDeviceKeys()
    const actual = await derivePairing(
      reloaded.privateKey,
      await exportPublicKey(phone.publicKey),
    )

    expect(actual.roomId).toBe(expected.roomId)
  })

  test('the key recovered from storage still cannot be read back out by script', async () => {
    await loadOrCreateDeviceKeys()
    const { privateKey } = await loadOrCreateDeviceKeys()

    expect(privateKey.extractable).toBe(false)
    await expect(crypto.subtle.exportKey('pkcs8', privateKey)).rejects.toThrow()
  })
})

describe('device name', () => {
  test('falls back to a guess before anything is chosen', async () => {
    // Never empty: the other device has to call this one something.
    expect(await loadDeviceName('Mac')).toBe('Mac')
  })

  test('remembers a chosen name across reloads', async () => {
    await saveDeviceName("Alpha's MacBook")

    expect(await loadDeviceName('Mac')).toBe("Alpha's MacBook")
  })

  test('ignores a blank name rather than leaving the device unnamed', async () => {
    await saveDeviceName("Alpha's MacBook")
    await saveDeviceName('   ')

    expect(await loadDeviceName('Mac')).toBe("Alpha's MacBook")
  })

  test('trims what it stores', async () => {
    await saveDeviceName('  padded  ')

    expect(await loadDeviceName('Mac')).toBe('padded')
  })
})

describe('paired peers', () => {
  async function aPeer(name: string) {
    const keys = await generateDeviceKeys()
    return {
      id: name,
      name,
      publicKey: await exportPublicKey(keys.publicKey),
      pairedAt: 1_700_000_000_000,
      lastSeenAt: 1_700_000_000_000,
    }
  }

  test('remembers a peer across reloads', async () => {
    await rememberPeer(await aPeer("Alpha's phone"))

    const peers = await listPeers()

    expect(peers).toHaveLength(1)
    expect(peers[0].name).toBe("Alpha's phone")
    expect(peers[0].publicKey).toHaveLength(65)
  })

  test('re-pairing the same device updates it instead of duplicating it', async () => {
    const peer = await aPeer('mac')
    await rememberPeer(peer)
    await rememberPeer({ ...peer, name: 'MacBook Pro' })

    const peers = await listPeers()

    expect(peers).toHaveLength(1)
    expect(peers[0].name).toBe('MacBook Pro')
  })

  test('forgetting a peer removes it', async () => {
    await rememberPeer(await aPeer('phone'))

    await forgetPeer('phone')

    expect(await listPeers()).toEqual([])
  })
})
