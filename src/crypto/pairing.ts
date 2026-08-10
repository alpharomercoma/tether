/**
 * Pairing crypto.
 *
 * Two devices exchange ECDH public keys out of band (over QR), then each derives the
 * same set of secrets from its own private key and the other's public key. Those
 * secrets key the relay room, so a hostile signalling relay cannot substitute itself.
 */
import { encode, toHex, type Bytes } from '../bytes'
import { SAFETY_ALPHABET } from './emoji'

const CURVE: EcKeyGenParams = { name: 'ECDH', namedCurve: 'P-256' }

/** Domain-separates this app's derivations from any other use of the same secret. */
const SALT = encode('tether/v1/pairing')

export interface DeviceKeys {
  privateKey: CryptoKey
  publicKey: CryptoKey
}

export interface Pairing {
  /** Relay room to meet in. Public, but unguessable without the shared secret. */
  roomId: string
  /** Encrypts the SDP handshake, so the relay carrying it cannot read or swap it. */
  relayPassword: string
  /** Five emoji shown on both screens. Matching means nobody is in the middle. */
  safetyCode: string[]
  /** Seals payloads on top of DTLS. See {@link ./seal}. */
  contentKey: CryptoKey
}

/**
 * Generates this device's long-term identity. The private key is non-extractable, so
 * it cannot be read back out of IndexedDB by script — only used.
 */
export async function generateDeviceKeys(): Promise<DeviceKeys> {
  const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits'])
  return { privateKey: pair.privateKey, publicKey: pair.publicKey }
}

/** Serialises a public key to the 65-byte uncompressed point, for the QR payload. */
export async function exportPublicKey(publicKey: CryptoKey): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))
}

/**
 * A short, stable id for a device, derived from its public key. Used to attribute
 * messages in history, so it must not change between sessions — which is why it comes
 * from the key rather than from anything the transport assigns.
 */
export async function fingerprint(publicKey: Bytes): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', publicKey))
  return toHex(digest.slice(0, 8) as Bytes)
}

async function sharedSecret(privateKey: CryptoKey, peerPublicKeyRaw: Bytes) {
  const peerPublicKey = await crypto.subtle.importKey(
    'raw',
    peerPublicKeyRaw,
    CURVE,
    true,
    [],
  )
  const bits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: peerPublicKey },
    privateKey,
    256,
  )
  return crypto.subtle.importKey('raw', bits, 'HKDF', false, ['deriveBits'])
}

async function expand(secret: CryptoKey, info: string, bits: number): Promise<Bytes> {
  const params: HkdfParams = {
    name: 'HKDF',
    hash: 'SHA-256',
    salt: SALT,
    info: encode(info),
  }
  return new Uint8Array(await crypto.subtle.deriveBits(params, secret, bits))
}

/** Derives every shared value both devices need, from one ECDH agreement. */
export async function derivePairing(
  privateKey: CryptoKey,
  peerPublicKeyRaw: Bytes,
): Promise<Pairing> {
  const secret = await sharedSecret(privateKey, peerPublicKeyRaw)
  return {
    roomId: toHex(await expand(secret, 'room-id', 128)),
    relayPassword: toHex(await expand(secret, 'relay-password', 256)),
    safetyCode: toSafetyCode(await expand(secret, 'safety-code', 40)),
    contentKey: await crypto.subtle.importKey(
      'raw',
      await expand(secret, 'content-key', 256),
      'AES-GCM',
      false,
      ['encrypt', 'decrypt'],
    ),
  }
}

/**
 * Maps 5 bytes onto 5 emoji. 256 is a whole multiple of 64, so the modulo introduces
 * no bias toward the start of the alphabet.
 */
function toSafetyCode(bytes: Bytes): string[] {
  return Array.from(bytes, b => SAFETY_ALPHABET[b % 64])
}
