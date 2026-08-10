import { expect, test, type Page } from '@playwright/test'

/**
 * The theme is stamped on the document before React runs, so these assertions read the
 * root attribute rather than a class on some component.
 */

const painted = (page: Page) => page.evaluate(() => document.documentElement.dataset.theme)

/** Pairs with nothing — Settings is only reachable once a device is paired, so these
 * tests drive the picker through the same storage the app uses. */
async function openWithSystem(page: Page, scheme: 'light' | 'dark') {
  await page.emulateMedia({ colorScheme: scheme })
  await page.goto('/')
  await page.waitForSelector('button:has-text("Scan the other device")')
}

test('follows the system when nothing has been chosen', async ({ page }) => {
  await openWithSystem(page, 'dark')
  expect(await painted(page)).toBe('dark')

  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  expect(await painted(page)).toBe('light')
})

test('an explicit choice overrides the system and survives a reload', async ({ page }) => {
  await openWithSystem(page, 'dark')

  await page.evaluate(() => localStorage.setItem('tether:theme', 'light'))
  await page.reload()

  // The system still says dark; the stored choice must win.
  expect(await painted(page)).toBe('light')
  expect(await page.evaluate(() => document.documentElement.style.colorScheme)).toBe(
    'light',
  )
})

test('the theme is already correct on the first paint', async ({ page }) => {
  // A theme applied by React would show the wrong one for a frame first — a black flash
  // on every load for anyone in light mode. The inline bootstrap has to have run by the
  // time the document is parsed, before any stylesheet or component work.
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/', { waitUntil: 'commit' })

  await expect
    .poll(() => page.evaluate(() => document.documentElement.dataset.theme ?? null))
    .toBe('light')
})

test('going back to system stops overriding', async ({ page }) => {
  await openWithSystem(page, 'dark')
  await page.evaluate(() => localStorage.setItem('tether:theme', 'light'))
  await page.reload()
  expect(await painted(page)).toBe('light')

  await page.evaluate(() => localStorage.removeItem('tether:theme'))
  await page.reload()

  expect(await painted(page)).toBe('dark')
})

test('the picker in Settings switches the theme and remembers it', async ({ browser }) => {
  // Settings only exists once a device is paired, so this one goes the whole way round
  // rather than writing storage directly — the point is to prove the control works.
  const [macContext, phoneContext] = await Promise.all([
    browser.newContext({ colorScheme: 'dark' }),
    browser.newContext({ colorScheme: 'dark' }),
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

  await mac.getByRole('button', { name: 'Settings' }).click()
  expect(await painted(mac)).toBe('dark')

  await mac.getByRole('radio', { name: 'Light' }).click()
  expect(await painted(mac)).toBe('light')

  await mac.reload()
  expect(await painted(mac)).toBe('light')

  await mac.getByRole('button', { name: 'Settings' }).click()
  await mac.getByRole('radio', { name: 'System' }).click()
  expect(await painted(mac)).toBe('dark')
})

test('the page background actually changes with the theme', async ({ page }) => {
  // Guards the palette itself, not just the attribute: a light theme whose tokens never
  // got redefined would still stamp data-theme and stay black.
  await openWithSystem(page, 'dark')
  const dark = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)

  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  const light = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)

  expect(dark).not.toBe(light)
  // Light really is lighter, rather than merely different.
  const brightness = (rgb: string) =>
    (rgb.match(/\d+/g) ?? []).slice(0, 3).reduce((sum, part) => sum + Number(part), 0)
  expect(brightness(light)).toBeGreaterThan(brightness(dark))
})
