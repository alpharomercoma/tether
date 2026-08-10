/**
 * Application-layer encryption for everything sent over a link.
 *
 * The WebRTC data channel is already DTLS-encrypted, and that cannot be turned off.
 * This layer sits on top because DTLS only authenticates whoever the signalling relay
 * introduced — sealing with a key derived from the out-of-band pairing binds the data
 * to the device whose safety code was actually verified.
 */
import { alloc, type Bytes } from '../bytes'

const NONCE_BYTES = 12

/** Prefixes a fresh random nonce to the AES-GCM ciphertext. */
export async function seal(key: CryptoKey, plaintext: Bytes): Promise<Bytes> {
  const nonce = crypto.getRandomValues(alloc(NONCE_BYTES))
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plaintext),
  )

  const sealed = alloc(nonce.length + ciphertext.length)
  sealed.set(nonce)
  sealed.set(ciphertext, nonce.length)
  return sealed
}

/** Reverses {@link seal}. Throws if the message was altered, truncated, or is not ours. */
export async function open(key: CryptoKey, sealed: Bytes): Promise<Bytes> {
  if (sealed.length <= NONCE_BYTES) {
    throw new Error('sealed message is too short to contain a nonce')
  }

  const nonce = sealed.subarray(0, NONCE_BYTES)
  const ciphertext = sealed.subarray(NONCE_BYTES)

  // AES-GCM verifies the tag during decrypt, so tampering surfaces as a rejection here
  // rather than as silently wrong plaintext.
  return new Uint8Array(
    await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonce }, key, ciphertext),
  )
}
