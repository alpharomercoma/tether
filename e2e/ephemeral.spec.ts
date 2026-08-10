import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * "Not saved" is a promise about storage, so these tests check storage — not just that
 * a bubble looks different. The load-bearing assertion is that nothing survives a
 * reload on either device, and that the peer never learns of it during reconciliation.
 */

async function pairedDevices(browser: Browser) {
  const [macContext, phoneContext] = await Promise.all([
    browser.newContext(),
    browser.newContext(),
  ])
  const mac = await macContext.newPage()
  const phone = await phoneContext.newPage()

  for (const page of [mac, phone]) {
    await page.goto('/')
    await page.getByText('No camera?').click()
    await page.waitForSelector('textarea#peer-code')
  }

  const macCode = await mac.locator('p.tabular').first().innerText()
  const phoneCode = await phone.locator('p.tabular').first().innerText()
  await mac.fill('textarea#peer-code', phoneCode)
  await phone.fill('textarea#peer-code', macCode)
  await mac.getByRole('button', { name: 'Pair with this code' }).click()
  await phone.getByRole('button', { name: 'Pair with this code' }).click()
  await mac.getByText('They match').click()
  await phone.getByText('They match').click()

  for (const page of [mac, phone]) {
    await expect(page.getByText(/ms · direct/)).toBeVisible({ timeout: 45_000 })
  }
  return { mac, phone }
}

/** Everything actually written to this device's message log. */
const stored = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<string[]>(resolve => {
        const request = indexedDB.open('tether-history')
        request.onsuccess = () => {
          const db = request.result
          const all = db.transaction('messages').objectStore('messages').getAll()
          all.onsuccess = () =>
            resolve((all.result as { body: string }[]).map(message => message.body))
          all.onerror = () => resolve([])
        }
        request.onerror = () => resolve([])
      }),
  )

async function sendUnsaved(page: Page, text: string) {
  await page.getByRole('button', { name: 'Send without saving' }).click()
  await page.fill('textarea[placeholder=Message]', text)
  await page.click('button[aria-label=Send]')
}

test('an unsaved message reaches the other device but neither log', async ({ browser }) => {
  const { mac, phone } = await pairedDevices(browser)

  await mac.fill('textarea[placeholder=Message]', 'keep this one')
  await mac.click('button[aria-label=Send]')
  await expect(phone.getByText('keep this one')).toBeVisible()

  await sendUnsaved(mac, 'hunter2-correct-horse')

  // It arrived.
  await expect(phone.getByText('hunter2-correct-horse')).toBeVisible()
  await expect(phone.getByText('Not saved').first()).toBeVisible()

  // And it is in neither device's storage, while the ordinary one is in both.
  expect(await stored(mac)).toEqual(['keep this one'])
  expect(await stored(phone)).toEqual(['keep this one'])
})

test('it does not survive a reload on either device', async ({ browser }) => {
  const { mac, phone } = await pairedDevices(browser)

  await sendUnsaved(mac, 'one-time-code-448211')
  await expect(phone.getByText('one-time-code-448211')).toBeVisible()

  await Promise.all([mac.reload(), phone.reload()])
  await expect(mac.getByText(/ms · direct/)).toBeVisible({ timeout: 45_000 })

  await expect(mac.getByText('one-time-code-448211')).toHaveCount(0)
  await expect(phone.getByText('one-time-code-448211')).toHaveCount(0)
})

test('it cannot come back through reconciliation', async ({ browser }) => {
  const { mac, phone } = await pairedDevices(browser)

  await sendUnsaved(mac, 'never-backfill-me')
  await expect(phone.getByText('never-backfill-me')).toBeVisible()

  // Drop the phone and bring it back: reconnecting triggers a backfill, which is the
  // path by which a message that was merely hidden would reappear.
  await phone.reload()
  await expect(phone.getByText(/ms · direct/)).toBeVisible({ timeout: 45_000 })
  await phone.waitForTimeout(1500)

  await expect(phone.getByText('never-backfill-me')).toHaveCount(0)
  expect(await stored(phone)).toEqual([])
})

test('Clear now removes it immediately', async ({ browser }) => {
  const { mac, phone } = await pairedDevices(browser)

  await sendUnsaved(mac, 'gone-in-a-moment')
  await expect(phone.getByText('gone-in-a-moment')).toBeVisible()

  await mac.getByRole('button', { name: 'Clear now' }).click()

  await expect(mac.getByText('gone-in-a-moment')).toHaveCount(0)
})

test('the toggle disarms itself after one message', async ({ browser }) => {
  const { mac, phone } = await pairedDevices(browser)

  await sendUnsaved(mac, 'the-secret')
  await expect(phone.getByText('the-secret')).toBeVisible()

  // The dangerous mistake is believing the next one is unsaved when it is not, so the
  // toggle must not stay armed.
  const toggle = mac.getByRole('button', { name: 'Send without saving' })
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')

  await mac.fill('textarea[placeholder=Message]', 'an ordinary follow-up')
  await mac.click('button[aria-label=Send]')

  await expect(phone.getByText('an ordinary follow-up')).toBeVisible()
  expect(await stored(phone)).toEqual(['an ordinary follow-up'])
})
