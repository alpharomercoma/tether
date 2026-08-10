import { describe, expect, test } from 'vitest'
import { provePairing } from './handshake'

/** An in-memory stand-in for Trystero's handshake `send` / `receive` pair. */
function wirePair() {
  const queues: Record<'ab' | 'ba', unknown[]> = { ab: [], ba: [] }
  const waiters: Record<'ab' | 'ba', ((v: unknown) => void)[]> = { ab: [], ba: [] }

  const push = (lane: 'ab' | 'ba', data: unknown) => {
    const waiter = waiters[lane].shift()
    if (waiter) waiter(data)
    else queues[lane].push(data)
  }

  const pull = (lane: 'ab' | 'ba') =>
    new Promise<{ data: unknown }>(resolve => {
      const queued = queues[lane].shift()
      if (queued !== undefined) resolve({ data: queued })
      else waiters[lane].push(v => resolve({ data: v }))
    })

  return {
    a: { send: (d: unknown) => push('ab', d), receive: () => pull('ba') },
    b: { send: (d: unknown) => push('ba', d), receive: () => pull('ab') },
  }
}

function aKey() {
  return crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
    'encrypt',
    'decrypt',
  ])
}

describe('provePairing', () => {
  test('both sides accept when they hold the same pairing key', async () => {
    const key = await aKey()
    const wire = wirePair()

    await expect(
      Promise.all([
        provePairing(key, true, wire.a.send, wire.a.receive),
        provePairing(key, false, wire.b.send, wire.b.receive),
      ]),
    ).resolves.toBeDefined()
  })

  test('both sides reject when their pairing keys differ', async () => {
    const wire = wirePair()
    const opts = { timeoutMs: 100 }

    const responder = provePairing(await aKey(), false, wire.b.send, wire.b.receive, opts)
    const initiator = provePairing(await aKey(), true, wire.a.send, wire.a.receive, opts)

    // The initiator catches it on the responder's proof. The responder never hears
    // back, so it must fall to the timeout rather than waiting forever.
    await expect(initiator).rejects.toThrow()
    await expect(responder).rejects.toThrow()
  })

  test('a peer that goes silent mid-handshake is denied rather than left pending', async () => {
    const wire = wirePair()

    await expect(
      provePairing(await aKey(), true, wire.a.send, wire.a.receive, { timeoutMs: 50 }),
    ).rejects.toThrow(/timed out/i)
  })

  test('a peer that echoes our own challenge back at us is rejected', async () => {
    // Without direction labels in the transcript, a peer could reflect our proof and
    // authenticate without holding the key at all.
    const key = await aKey()
    const wire = wirePair()

    const initiator = provePairing(key, true, wire.a.send, wire.a.receive)
    const opening = (await wire.b.receive()).data
    wire.b.send(opening)

    await expect(initiator).rejects.toThrow()
  })
})
