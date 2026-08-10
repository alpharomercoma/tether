import { beforeEach, describe, expect, test } from 'vitest'
import { openHistory, type History, type Message } from './history'

const MAC = 'mac'
const PHONE = 'phone'

let history: History
let dbCount = 0

beforeEach(() => {
  // A fresh database per test, so nothing leaks between them.
  history = openHistory(`history-test-${dbCount++}`)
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

describe('append and recent', () => {
  test('reads messages back oldest first', async () => {
    await history.append(message(MAC, 1, 'first'))
    await history.append(message(PHONE, 1, 'second'))
    await history.append(message(MAC, 2, 'third'))

    expect((await history.recent(10)).map(m => m.body)).toEqual([
      'first',
      'second',
      'third',
    ])
  })

  test('recent returns the newest window, still oldest first', async () => {
    for (let i = 1; i <= 5; i++) await history.append(message(MAC, i, `m${i}`))

    expect((await history.recent(2)).map(m => m.body)).toEqual(['m4', 'm5'])
  })

  test('appending the same message twice leaves one copy', async () => {
    // Backfill re-sends anything the peer might have missed, so duplicates are the
    // normal case rather than an error.
    await history.append(message(MAC, 1, 'once'))
    await history.append(message(MAC, 1, 'once'))

    expect(await history.recent(10)).toHaveLength(1)
  })

  test('refuses to store a message marked as not-saved', async () => {
    // The guarantee has to be structural. Relying on every call site remembering to
    // skip the write means one forgotten branch puts a password on disk forever.
    await history.append({ ...message(MAC, 1, 'a password'), ephemeral: true })

    expect(await history.recent(10)).toEqual([])
  })

  test('a not-saved message never reaches a peer through backfill', async () => {
    await history.append({ ...message(MAC, 1, 'a password'), ephemeral: true })
    await history.append(message(MAC, 2, 'ordinary'))

    expect((await history.since({})).map(m => m.body)).toEqual(['ordinary'])
    expect(await history.highWaterMarks()).toEqual({ [MAC]: 2 })
  })
})

describe('nextCounter', () => {
  test('starts at one and advances past what is stored', async () => {
    expect(await history.nextCounter(MAC)).toBe(1)

    await history.append(message(MAC, 1, 'a'))
    await history.append(message(MAC, 2, 'b'))

    expect(await history.nextCounter(MAC)).toBe(3)
  })

  test('counts each device separately', async () => {
    await history.append(message(MAC, 7, 'a'))

    expect(await history.nextCounter(PHONE)).toBe(1)
  })
})

describe('backfill', () => {
  test('high water marks report the newest counter held per device', async () => {
    await history.append(message(MAC, 1, 'a'))
    await history.append(message(MAC, 2, 'b'))
    await history.append(message(PHONE, 5, 'c'))

    expect(await history.highWaterMarks()).toEqual({ [MAC]: 2, [PHONE]: 5 })
  })

  test('since returns only what the peer is missing', async () => {
    await history.append(message(MAC, 1, 'seen'))
    await history.append(message(MAC, 2, 'missed'))
    await history.append(message(MAC, 3, 'also missed'))

    const missing = await history.since({ [MAC]: 1 })

    expect(missing.map(m => m.body)).toEqual(['missed', 'also missed'])
  })

  test('since returns everything from a device the peer has never heard of', async () => {
    await history.append(message(MAC, 1, 'a'))
    await history.append(message(PHONE, 1, 'b'))

    const missing = await history.since({ [MAC]: 1 })

    expect(missing.map(m => m.body)).toEqual(['b'])
  })

  test('since returns nothing when the peer is already current', async () => {
    await history.append(message(MAC, 1, 'a'))

    expect(await history.since({ [MAC]: 1 })).toEqual([])
  })

  test('a peer ahead of us is not sent its own messages back', async () => {
    await history.append(message(MAC, 1, 'a'))

    expect(await history.since({ [MAC]: 9 })).toEqual([])
  })
})

describe('clearAll', () => {
  test('empties the history', async () => {
    await history.append(message(MAC, 1, 'a'))

    await history.clearAll()

    expect(await history.recent(10)).toEqual([])
    expect(await history.highWaterMarks()).toEqual({})
  })
})
