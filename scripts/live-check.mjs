// Verifies the deployed site, not a local build: asset paths under the Pages subpath,
// the service worker (which cannot register behind the dev server's self-signed cert),
// and two real peers pairing and talking through public relays.
//   node scripts/live-check.mjs
import { createHash, randomBytes } from 'node:crypto'
import { chromium } from 'playwright'

const URL = process.env.URL ?? 'https://alpharomercoma.github.io/tether/'
const sha256 = data => createHash('sha256').update(data).digest('hex')
const step = message => console.log(`\n▸ ${message}`)

const browser = await chromium.launch()
const fail = message => {
  console.error(`  ✗ ${message}`)
  process.exitCode = 1
}

step('Loading the deployed page')
const solo = await (await browser.newContext()).newPage()
const problems = []
solo.on('console', m => m.type() === 'error' && problems.push(m.text()))
solo.on('requestfailed', r => problems.push(`${r.url()} — ${r.failure()?.errorText}`))

await solo.goto(URL, { waitUntil: 'networkidle' })
await solo.waitForSelector('button:has-text("Scan the other device")')
console.log('  ✓ pair screen rendered')
if (problems.length) fail(`console/network errors:\n    ${problems.join('\n    ')}`)
else console.log('  ✓ no console or network errors')

step('Checking the PWA layer on real HTTPS')
// Precaching happens during install and fills the cache progressively, so waiting for
// the worker to go active and reading immediately can catch a half-filled cache — or,
// if a reload interrupted the install, an empty one. Wait for the cache to settle.
await solo.waitForFunction(
  async () => {
    const registration = await navigator.serviceWorker.getRegistration()
    if (!registration?.active) return false
    const names = await caches.keys()
    let entries = 0
    for (const name of names) entries += (await (await caches.open(name)).keys()).length
    return entries > 0
  },
  { timeout: 60_000 },
)

// A worker only controls the page from the next navigation onwards.
await solo.reload()
await solo.waitForFunction(() => !!navigator.serviceWorker.controller, { timeout: 30_000 })
const pwa = await solo.evaluate(async () => {
  const registration = await navigator.serviceWorker.getRegistration()
  const names = await caches.keys()
  let entries = 0
  for (const name of names) entries += (await (await caches.open(name)).keys()).length
  const manifest = await (
    await fetch(document.querySelector('link[rel=manifest]').href)
  ).json()
  return {
    scope: registration.scope,
    entries,
    manifest: {
      name: manifest.name,
      start_url: manifest.start_url,
      icons: manifest.icons.length,
    },
  }
})
console.log(`  ✓ service worker active at ${pwa.scope}, ${pwa.entries} files precached`)
console.log(`  ✓ manifest: ${pwa.manifest.name}, start_url ${pwa.manifest.start_url}`)

step('Serving the app with the network cut')
await solo.context().setOffline(true)
await solo.reload({ waitUntil: 'domcontentloaded' })
if (await solo.getByText('Pair your two devices').isVisible()) {
  console.log('  ✓ offline reload still renders')
} else {
  fail('offline reload did not render')
}
await solo.context().setOffline(false)

step('Pairing two devices on the live site')
const [macContext, phoneContext] = await Promise.all([
  browser.newContext(),
  browser.newContext({ viewport: { width: 420, height: 860 } }),
])
const mac = await macContext.newPage()
const phone = await phoneContext.newPage()

for (const page of [mac, phone]) {
  await page.goto(URL)
  await page.getByText('No camera?').click()
  await page.waitForSelector('textarea#peer-code')
}

const macCode = await mac.locator('p.tabular').first().innerText()
const phoneCode = await phone.locator('p.tabular').first().innerText()
await mac.fill('textarea#peer-code', phoneCode)
await phone.fill('textarea#peer-code', macCode)
await mac.getByRole('button', { name: 'Pair with this code' }).click()
await phone.getByRole('button', { name: 'Pair with this code' }).click()

const safety = page =>
  page.locator('p[aria-label^="Safety code"]').getAttribute('aria-label')
const [macSafety, phoneSafety] = [await safety(mac), await safety(phone)]
if (macSafety !== phoneSafety) fail('safety codes differ')
else console.log(`  ✓ safety codes match — ${macSafety}`)

await mac.getByText('They match').click()
await phone.getByText('They match').click()

const started = Date.now()
for (const page of [mac, phone]) {
  await page.waitForFunction(() => document.body.innerText.includes('ms · direct'), {
    timeout: 60_000,
  })
}
console.log(
  `  ✓ connected in ${((Date.now() - started) / 1000).toFixed(1)}s — ${await phone
    .locator('header p.tabular')
    .innerText()}`,
)

step('Sending a file through the deployed build')
const content = randomBytes(2 * 1024 * 1024)
await mac.locator('input[type=file]').setInputFiles({
  name: 'live-check.bin',
  mimeType: 'application/octet-stream',
  buffer: content,
})
const sheet = mac.getByRole('dialog')
await sheet.getByRole('radio', { name: /Original/ }).check()
await sheet.getByRole('button', { name: 'Send', exact: true }).click()
await phone
  .getByRole('button', { name: 'Save' })
  .waitFor({ state: 'visible', timeout: 90_000 })

const received = await phone.evaluate(async () => {
  const incoming = await (
    await navigator.storage.getDirectory()
  ).getDirectoryHandle('incoming')
  for await (const [, handle] of incoming.entries()) {
    const digest = await crypto.subtle.digest(
      'SHA-256',
      await (await handle.getFile()).arrayBuffer(),
    )
    return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('')
  }
  return null
})
if (received === sha256(content)) console.log('  ✓ file arrived byte for byte')
else fail(`hash mismatch: ${received} vs ${sha256(content)}`)

await browser.close()
console.log(process.exitCode ? '\nLive check FAILED.' : '\nLive site verified.')
