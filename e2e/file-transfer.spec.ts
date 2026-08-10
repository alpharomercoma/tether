import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test, type Browser, type Page } from '@playwright/test'

/**
 * The whole stack, through the real UI: pair, attach, choose a mode, send, save on the
 * other side, and check the bytes actually match. Byte-exactness is the promise the
 * send-mode copy makes, so it is worth verifying rather than assuming.
 */

const sha256 = (data: Buffer | Uint8Array) =>
  createHash('sha256').update(data).digest('hex')

/**
 * Each peer needs its own browser context. Two pages in one context share IndexedDB,
 * which means they load the same device identity and are not two devices at all.
 */
async function twoDevices(browser: Browser) {
  const [macContext, phoneContext] = await Promise.all([
    browser.newContext(),
    browser.newContext(),
  ])
  return { mac: await macContext.newPage(), phone: await phoneContext.newPage() }
}

async function pair(a: Page, b: Page) {
  await a.goto('/')
  await b.goto('/')
  // The written code is the fallback path; the primary one needs a camera.
  await a.getByText('No camera?').click()
  await b.getByText('No camera?').click()
  await a.waitForSelector('textarea#peer-code')
  await b.waitForSelector('textarea#peer-code')

  const aCode = await a.locator('p.tabular').first().innerText()
  const bCode = await b.locator('p.tabular').first().innerText()

  await a.fill('textarea#peer-code', bCode)
  await b.fill('textarea#peer-code', aCode)
  await a.getByRole('button', { name: 'Pair with this code' }).click()
  await b.getByRole('button', { name: 'Pair with this code' }).click()
  await a.getByText('They match').click()
  await b.getByText('They match').click()

  for (const page of [a, b]) {
    await expect(page.getByText(/ms · direct/)).toBeVisible({ timeout: 45_000 })
  }
}

/** Sends `content` from `from`, saves it on `to`, and returns what landed. */
async function sendAndSave(
  from: Page,
  to: Page,
  file: { name: string; mimeType: string; content: Buffer },
  mode: RegExp,
): Promise<Buffer> {
  await from.locator('input[type=file]').setInputFiles({
    name: file.name,
    mimeType: file.mimeType,
    buffer: file.content,
  })

  const sheet = from.getByRole('dialog')
  await sheet.getByRole('radio', { name: mode }).check()
  await sheet.getByRole('button', { name: 'Send', exact: true }).click()

  const save = to.getByRole('button', { name: 'Save' })
  await expect(save).toBeVisible({ timeout: 60_000 })

  const [download] = await Promise.all([to.waitForEvent('download'), save.click()])
  return readFile(await download.path())
}

test('a file arrives byte for byte, sent as the original', async ({ browser }) => {
  const { mac, phone } = await twoDevices(browser)
  await pair(mac, phone)

  // Random bytes: incompressible, so nothing can accidentally "work" via a shortcut.
  const content = randomBytes(3 * 1024 * 1024)
  const saved = await sendAndSave(
    mac,
    phone,
    { name: 'payload.bin', mimeType: 'application/octet-stream', content },
    /Original/,
  )

  expect(saved.length).toBe(content.length)
  expect(sha256(saved)).toBe(sha256(content))
})

test('a compressed file also arrives byte for byte', async ({ browser }) => {
  const { mac, phone } = await twoDevices(browser)
  await pair(mac, phone)

  // Highly compressible, so the gzip path is genuinely exercised.
  const content = Buffer.from('log line 42 — nothing unusual\n'.repeat(60_000))
  const saved = await sendAndSave(
    mac,
    phone,
    { name: 'build.log', mimeType: 'text/plain', content },
    /Compressed/,
  )

  expect(sha256(saved)).toBe(sha256(content))
})

test('two files with the same name stay distinct', async ({ browser }) => {
  // Received files used to be matched to their message by filename, so a second file
  // called the same thing overwrote the first one's record: the first bubble ended up
  // offering the second file's bytes, and the second bubble offered nothing at all.
  const { mac, phone } = await twoDevices(browser)
  await pair(mac, phone)

  const first = Buffer.from('the first report, entirely different content')
  const second = Buffer.from('the second report')

  for (const content of [first, second]) {
    await mac.locator('input[type=file]').setInputFiles({
      name: 'report.txt',
      mimeType: 'text/plain',
      buffer: content,
    })
    const sheet = mac.getByRole('dialog')
    await sheet.getByRole('radio', { name: /Original/ }).check()
    await sheet.getByRole('button', { name: 'Send', exact: true }).click()
    await sheet.waitFor({ state: 'detached' })
  }

  // Both must be independently saveable — under the old matching the second had no
  // Save button, because its record never got a storage location written to it.
  const saves = phone.getByRole('button', { name: 'Save' })
  await expect(saves).toHaveCount(2, { timeout: 60_000 })

  const saved: string[] = []
  for (const index of [0, 1]) {
    const [download] = await Promise.all([
      phone.waitForEvent('download'),
      saves.nth(index).click(),
    ])
    saved.push((await readFile(await download.path())).toString())
  }

  // Each bubble offers its own file, in order, rather than both pointing at one.
  expect(saved).toEqual([first.toString(), second.toString()])
})
