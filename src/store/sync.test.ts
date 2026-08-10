import { beforeEach, describe, expect, test } from 'vitest'
import { openHistory, type History, type Message } from './history'
import { startSync } from './sync'
import { createLinkPair } from '../test/fake-link'

const MAC = 'mac'
const PHONE = 'phone'

let mac: History
let phone: History
let dbCount = 0

beforeEach(() => {
  mac = openHistory(`sync-mac-${dbCount}`)
  phone = openHistory(`sync-phone-${dbCount}`)
  dbCount++
})

function message(deviceId: string, counter: number, body: string): Message {
  return {
    id: `${deviceId}:${counter}`,
    deviceId,
    counter,
    kind: 'text',
    body,
    sentAt: 1_700_000_000_000 + counter,
  }
}

/** Lets the in-memory link and both IndexedDB round trips settle. */
const settle = () => new Promise(resolve => setTimeout(resolve, 50))

const bodies = async (history: History) => (await history.recent(50)).map(m => m.body)

describe('startSync', () => {
  test('two devices converge on the union of what each was holding', async () => {
    await mac.append(message(MAC, 1, 'from the mac'))
    await phone.append(message(PHONE, 1, 'from the phone'))

    const link = createLinkPair()
    startSync({ link: link.a, history: mac })
    startSync({ link: link.b, history: phone })
    link.connect()
    await settle()

    expect(await bodies(mac)).toEqual(['from the mac', 'from the phone'])
    expect(await bodies(phone)).toEqual(['from the mac', 'from the phone'])
  })

  test('a device that missed several messages receives all of them', async () => {
    await mac.append(message(MAC, 1, 'one'))
    await mac.append(message(MAC, 2, 'two'))
    await mac.append(message(MAC, 3, 'three'))
    await phone.append(message(MAC, 1, 'one'))

    const link = createLinkPair()
    startSync({ link: link.a, history: mac })
    startSync({ link: link.b, history: phone })
    link.connect()
    await settle()

    expect(await bodies(phone)).toEqual(['one', 'two', 'three'])
  })

  test('syncing twice does not duplicate anything', async () => {
    await mac.append(message(MAC, 1, 'only once'))

    const first = createLinkPair()
    startSync({ link: first.a, history: mac })
    startSync({ link: first.b, history: phone })
    first.connect()
    await settle()

    const second = createLinkPair()
    startSync({ link: second.a, history: mac })
    startSync({ link: second.b, history: phone })
    second.connect()
    await settle()

    expect(await bodies(phone)).toEqual(['only once'])
  })

  test('reports arriving messages so the UI can redraw', async () => {
    await mac.append(message(MAC, 1, 'incoming'))
    const seen: Message[] = []

    const link = createLinkPair()
    startSync({ link: link.a, history: mac })
    startSync({ link: link.b, history: phone, onMessages: batch => seen.push(...batch) })
    link.connect()
    await settle()

    expect(seen.map(m => m.body)).toEqual(['incoming'])
  })

  test('each side learns what the other calls itself', async () => {
    // Otherwise renaming a device would only ever change the label on that device,
    // and the peer would keep showing whatever it captured at pairing time.
    let macHeard: string | undefined
    let phoneHeard: string | undefined

    const link = createLinkPair()
    startSync({
      link: link.a,
      history: mac,
      deviceName: 'Alpha MacBook',
      onPeerName: n => (macHeard = n),
    })
    startSync({
      link: link.b,
      history: phone,
      deviceName: 'Poco X8',
      onPeerName: n => (phoneHeard = n),
    })
    link.connect()
    await settle()

    expect(macHeard).toBe('Poco X8')
    expect(phoneHeard).toBe('Alpha MacBook')
  })

  test('nothing is exchanged while the link is down', async () => {
    await mac.append(message(MAC, 1, 'stays put'))

    const link = createLinkPair()
    startSync({ link: link.a, history: mac })
    startSync({ link: link.b, history: phone })
    await settle()

    expect(await bodies(phone)).toEqual([])
  })

  test('stopping sync detaches it from the link', async () => {
    await mac.append(message(MAC, 1, 'never sent'))

    const link = createLinkPair()
    const stop = startSync({ link: link.a, history: mac })
    startSync({ link: link.b, history: phone })
    stop()
    link.connect()
    await settle()

    expect(await bodies(phone)).toEqual([])
  })
})
