/**
 * Durable identity.
 *
 * This device's keypair and the devices it has paired with live in IndexedDB. The
 * private key is stored as a `CryptoKey`, not as raw bytes: structured clone preserves
 * non-extractable keys, so the browser can use the key on later visits while script
 * still cannot read the secret out of it.
 */
import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { generateDeviceKeys, type DeviceKeys } from '../crypto/pairing'
import type { Bytes } from '../bytes'

export const DB_NAME = 'tether-identity'
const DB_VERSION = 1

/** A device this one has paired with, and can reconnect to without scanning again. */
export interface PairedPeer {
  id: string
  name: string
  publicKey: Bytes
  pairedAt: number
  lastSeenAt: number
}

interface IdentityDB extends DBSchema {
  self: { key: string; value: DeviceKeys }
  peers: { key: string; value: PairedPeer }
}

const SELF_KEY = 'device-keys'

function connect(): Promise<IDBPDatabase<IdentityDB>> {
  return openDB<IdentityDB>(DB_NAME, DB_VERSION, {
    upgrade(db) {
      db.createObjectStore('self')
      db.createObjectStore('peers', { keyPath: 'id' })
    },
  })
}

/**
 * Returns this device's long-term keypair, generating it the first time. Every later
 * call returns the same identity, which is what lets a pairing outlive a reload.
 */
export async function loadOrCreateDeviceKeys(): Promise<DeviceKeys> {
  const db = await connect()
  try {
    const existing = await db.get('self', SELF_KEY)
    if (existing) return existing

    const fresh = await generateDeviceKeys()
    await db.put('self', fresh, SELF_KEY)
    return fresh
  } finally {
    db.close()
  }
}

/** Records a pairing, or refreshes one that already exists. */
export async function rememberPeer(peer: PairedPeer): Promise<void> {
  const db = await connect()
  try {
    await db.put('peers', peer)
  } finally {
    db.close()
  }
}

/** Every device paired with this one, oldest pairing first. */
export async function listPeers(): Promise<PairedPeer[]> {
  const db = await connect()
  try {
    const peers = await db.getAll('peers')
    return peers.sort((a, b) => a.pairedAt - b.pairedAt)
  } finally {
    db.close()
  }
}

/** Drops a pairing. The peer must scan again to reconnect. */
export async function forgetPeer(id: string): Promise<void> {
  const db = await connect()
  try {
    await db.delete('peers', id)
  } finally {
    db.close()
  }
}
