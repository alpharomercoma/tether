/**
 * Mutual proof that both peers hold the same pairing key.
 *
 * Trystero's `onPeerHandshake` runs this after the transport connects but before the
 * peer becomes active, so a device that cannot prove the pairing never reaches the app
 * at all — it does not appear in the peer list and its messages are dropped.
 *
 * The transcript binds both nonces and a direction label. Without the label a peer
 * could simply reflect our own proof back at us and authenticate holding nothing.
 */
import { alloc, concat, encode, fromBase64, toBase64, type Bytes } from '../bytes'
import { open, seal } from '../crypto/seal'

const NONCE_BYTES = 16
const FROM_INITIATOR = encode('tether/v1/auth/initiator')
const FROM_RESPONDER = encode('tether/v1/auth/responder')

interface Options {
  timeoutMs?: number
}

/** The only two fields either side ever sends, both base64. */
type HandshakeMessage = { nonce?: string; proof?: string }

type Send = (data: HandshakeMessage) => void | Promise<void>
type Receive = () => Promise<{ data: unknown }>

/** Resolves to accept the peer; throws to deny it. */
export async function provePairing(
  key: CryptoKey,
  isInitiator: boolean,
  send: Send,
  receive: Receive,
  { timeoutMs = 10_000 }: Options = {},
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  const next = () => withTimeout(receive(), deadline)

  const myNonce = crypto.getRandomValues(alloc(NONCE_BYTES))

  if (isInitiator) {
    await send({ nonce: toBase64(myNonce) })

    const reply = asRecord(await next())
    const theirNonce = fromBase64(asString(reply.nonce, 'responder nonce'))
    await verify(key, reply.proof, FROM_RESPONDER, myNonce, theirNonce)

    await send({ proof: toBase64(await prove(key, FROM_INITIATOR, myNonce, theirNonce)) })
    return
  }

  const opening = asRecord(await next())
  const theirNonce = fromBase64(asString(opening.nonce, 'initiator nonce'))

  await send({
    nonce: toBase64(myNonce),
    proof: toBase64(await prove(key, FROM_RESPONDER, theirNonce, myNonce)),
  })

  const closing = asRecord(await next())
  await verify(key, closing.proof, FROM_INITIATOR, theirNonce, myNonce)
}

/** The transcript both sides must agree on, sealed under the pairing key. */
function transcript(label: Bytes, initiatorNonce: Bytes, responderNonce: Bytes): Bytes {
  return concat(label, initiatorNonce, responderNonce)
}

function prove(key: CryptoKey, label: Bytes, initiatorNonce: Bytes, responderNonce: Bytes) {
  return seal(key, transcript(label, initiatorNonce, responderNonce))
}

async function verify(
  key: CryptoKey,
  proof: unknown,
  label: Bytes,
  initiatorNonce: Bytes,
  responderNonce: Bytes,
): Promise<void> {
  const opened = await open(key, fromBase64(asString(proof, 'proof')))
  const expected = transcript(label, initiatorNonce, responderNonce)

  if (opened.length !== expected.length || !opened.every((b, i) => b === expected[i])) {
    throw new Error('handshake proof did not match the expected transcript')
  }
}

function asRecord(message: { data: unknown }): Record<string, unknown> {
  if (typeof message.data !== 'object' || message.data === null) {
    throw new Error('handshake message was not an object')
  }
  return message.data as Record<string, unknown>
}

function asString(value: unknown, what: string): string {
  if (typeof value !== 'string') throw new Error(`handshake message is missing its ${what}`)
  return value
}

function withTimeout<T>(promise: Promise<T>, deadline: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  const expiry = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error('handshake timed out')),
      Math.max(0, deadline - Date.now()),
    )
  })
  return Promise.race([promise, expiry]).finally(() => clearTimeout(timer))
}
