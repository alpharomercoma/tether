/**
 * Dev-only harness driven by the end-to-end tests.
 *
 * RelayLink cannot be unit tested honestly — mocking Trystero would only prove the mock
 * works. So the tests drive two real browser contexts through this page, using the same
 * modules the app uses. It is not part of the production bundle.
 */
import { decode, encode, fromBase64, toBase64, type Bytes } from '../bytes'
import {
  derivePairing,
  exportPublicKey,
  generateDeviceKeys,
  type DeviceKeys,
} from '../crypto/pairing'
import { createRelayLink } from '../transport/relay-link'
import type { Link } from '../transport/link'

/** What a peer needs to reach the room, minus the secret that authenticates it. */
export interface RoomCoordinates {
  roomId: string
  relayPassword: string
}

export interface Harness {
  createIdentity(): Promise<string>
  connect(peerPublicKeyB64: string): Promise<{ safetyCode: string[] } & RoomCoordinates>
  /**
   * Joins a room by its coordinates with a content key that matches nothing — the
   * shape of an intruder who has learned where the pairing meets but not the pairing
   * itself. Exists so the tests can prove the handshake denies such a peer.
   */
  intrude(room: RoomCoordinates): Promise<void>
  state(): string
  sendChat(text: string): Promise<void>
  received(): string[]
  rtt(): Promise<number>
  close(): void
}

let keys: DeviceKeys | undefined
let link: Link | undefined
const inbox: string[] = []

function listen(created: Link) {
  link = created
  created.on('chat', (data: Bytes) => inbox.push(decode(data)))
}

const harness: Harness = {
  async createIdentity() {
    keys = await generateDeviceKeys()
    return toBase64(await exportPublicKey(keys.publicKey))
  },

  async connect(peerPublicKeyB64) {
    if (!keys) throw new Error('call createIdentity first')

    const pairing = await derivePairing(keys.privateKey, fromBase64(peerPublicKeyB64))
    listen(createRelayLink(pairing))

    return {
      safetyCode: pairing.safetyCode,
      roomId: pairing.roomId,
      relayPassword: pairing.relayPassword,
    }
  },

  async intrude({ roomId, relayPassword }) {
    const contentKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])

    listen(createRelayLink({ roomId, relayPassword, contentKey, safetyCode: [] }))
  },

  state: () => link?.state ?? 'disconnected',

  async sendChat(text) {
    if (!link) throw new Error('not connected')
    await link.send('chat', encode(text))
  },

  received: () => [...inbox],

  rtt: () => {
    if (!link) throw new Error('not connected')
    return link.rtt()
  },

  close: () => link?.close(),
}

declare global {
  interface Window {
    tether: Harness
  }
}

window.tether = harness
document.body.dataset.ready = 'true'
