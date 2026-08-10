import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * The offline path: two devices connect by showing each other codes, with no relay
 * involved at all. The camera is bypassed here — the codes are handed across directly —
 * but everything below that is the real thing.
 */

async function openPeer(browser: Browser): Promise<{ page: Page; key: string }> {
  const page = await (await browser.newContext()).newPage()
  await page.goto('/e2e-harness.html')
  await page.waitForSelector('body[data-ready="true"]')
  return { page, key: await page.evaluate(() => window.tether.createIdentity()) }
}

const connected = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => window.tether.state()), { timeout: 30_000 })
    .toBe('connected')

test('two devices connect by exchanging codes, with no relay', async ({ browser }) => {
  const mac = await openPeer(browser)
  const phone = await openPeer(browser)

  // Mac shows an offer; the phone scans it and shows an answer; the Mac scans back.
  const offer = await mac.page.evaluate(key => window.tether.qrOffer(key), phone.key)
  const answer = await phone.page.evaluate(
    ([key, code]) => window.tether.qrAnswer(key, code),
    [mac.key, offer] as const,
  )
  await mac.page.evaluate(code => window.tether.qrAcceptAnswer(code), answer)

  await connected(mac.page)
  await connected(phone.page)

  await mac.page.evaluate(() => window.tether.sendChat('over the wire, no relay'))
  await expect
    .poll(() => phone.page.evaluate(() => window.tether.received()))
    .toEqual(['over the wire, no relay'])

  await phone.page.evaluate(() => window.tether.sendChat('received'))
  await expect
    .poll(() => mac.page.evaluate(() => window.tether.received()))
    .toEqual(['received'])
})

test('the codes stay small enough for a QR to carry comfortably', async ({ browser }) => {
  const mac = await openPeer(browser)
  const phone = await openPeer(browser)

  const offer = await mac.page.evaluate(key => window.tether.qrOffer(key), phone.key)
  const answer = await phone.page.evaluate(
    ([key, code]) => window.tether.qrAnswer(key, code),
    [mac.key, offer] as const,
  )

  // Gzipping the full SDP measured 596 base64 characters, which needs a dense code that
  // is awkward to scan across a desk. Trimming to the essential fields should beat it
  // by a wide margin, on a real description rather than a fixture.
  for (const code of [offer, answer]) {
    expect(code.length).toBeLessThan(300)
    expect(code).toMatch(/^[A-Za-z0-9_-]+$/)
  }
})
