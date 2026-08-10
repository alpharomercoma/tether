import { expect, test, type Page } from '@playwright/test'

/**
 * Two real browser contexts, pairing through a public relay and then talking directly
 * over WebRTC. Mocking the relay here would only prove the mock works, so this test
 * uses the real thing — which is also why it is slower and lives outside `npm test`.
 */

async function openPeer(page: Page): Promise<string> {
  await page.goto('/e2e-harness.html')
  await page.waitForSelector('body[data-ready="true"]')
  return page.evaluate(() => window.tether.createIdentity())
}

async function connect(page: Page, peerPublicKey: string) {
  return page.evaluate(key => window.tether.connect(key), peerPublicKey)
}

const connected = (page: Page) =>
  expect.poll(() => page.evaluate(() => window.tether.state())).toBe('connected')

test('two peers pair, connect, and exchange a message', async ({ browser }) => {
  const mac = await browser.newPage()
  const phone = await browser.newPage()

  // Stand in for the QR scan: each side learns the other's public key out of band.
  const [macKey, phoneKey] = [await openPeer(mac), await openPeer(phone)]

  const [macPairing, phonePairing] = await Promise.all([
    connect(mac, phoneKey),
    connect(phone, macKey),
  ])

  // The check a person makes by eye before trusting the pairing.
  expect(macPairing.safetyCode).toEqual(phonePairing.safetyCode)
  expect(macPairing.safetyCode).toHaveLength(5)

  await connected(mac)
  await connected(phone)

  await mac.evaluate(() => window.tether.sendChat('hello from the mac'))

  await expect
    .poll(() => phone.evaluate(() => window.tether.received()))
    .toEqual(['hello from the mac'])

  // Replying proves the channel is genuinely bidirectional, not just fan-out.
  await phone.evaluate(() => window.tether.sendChat('hello back'))
  await expect
    .poll(() => mac.evaluate(() => window.tether.received()))
    .toEqual(['hello back'])
})

test('an intruder who knows the room but not the pairing is never admitted', async ({
  browser,
}) => {
  const mac = await browser.newPage()
  const phone = await browser.newPage()
  const intruder = await browser.newPage()

  const [macKey, phoneKey] = [await openPeer(mac), await openPeer(phone)]
  await openPeer(intruder)

  const [room] = await Promise.all([connect(mac, phoneKey), connect(phone, macKey)])
  await connected(mac)

  // Same room, same relay password, wrong content key. The handshake runs before a
  // peer becomes active, so this one must never reach 'connected'.
  await intruder.evaluate(
    coords => window.tether.intrude(coords),
    { roomId: room.roomId, relayPassword: room.relayPassword },
  )

  // Give it longer than the 10s handshake timeout to actually try and be turned away.
  // Polling for `not connected` would otherwise pass simply by looking too early.
  await intruder.waitForTimeout(15_000)

  expect(await intruder.evaluate(() => window.tether.state())).not.toBe('connected')
  expect(await intruder.evaluate(() => window.tether.received())).toEqual([])

  // The honest pair must be unaffected by the intrusion attempt.
  await mac.evaluate(() => window.tether.sendChat('still working'))
  await expect
    .poll(() => phone.evaluate(() => window.tether.received()))
    .toEqual(['still working'])
})
