// Real-device verification: the phone's Chrome (over CDP) paired with a browser on
// this Mac, both hitting the LAN preview server. Run the preview server first, then:
//   adb forward tcp:9222 localabstract:chrome_devtools_remote
//   BASE=https://<mac-lan-ip>:4400/ node scripts/device-check.mjs
import { createHash, randomBytes } from 'node:crypto'

import { chromium } from 'playwright'

const BASE = process.env.BASE ?? 'https://192.168.100.192:4400/'
const CDP = process.env.CDP ?? 'http://localhost:9222'
const sha256 = data => createHash('sha256').update(data).digest('hex')

const step = message => console.log(`\n▸ ${message}`)

const phoneBrowser = await chromium.connectOverCDP(CDP)
const openTabs = phoneBrowser
  .contexts()
  .flatMap(context => context.pages())
  .filter(page => page.url().startsWith(BASE))

if (!openTabs.length) throw new Error(`no Tether page open on the phone at ${BASE}`)

// Repeated runs leave tabs behind, and picking an arbitrary one means testing whichever
// stale state it happened to be in. Keep the newest and close the rest.
const phone = openTabs.at(-1)
for (const stale of openTabs.slice(0, -1)) await stale.close().catch(() => {})

// A background tab on Android is not painted, so every element reports a zero box and
// Playwright waits forever on something it can see but cannot click.
await phone.bringToFront()

const macBrowser = await chromium.launch()
const macContext = await macBrowser.newContext({ ignoreHTTPSErrors: true })
const mac = await macContext.newPage()

step('Loading Tether on both devices')
await mac.goto(BASE)
await phone.goto(BASE)

// Start from nothing, so a previous run's pairing does not make this one pass by
// accident — and so the timings measured below are for a first connection.
for (const page of [mac, phone]) {
  await page.evaluate(async () => {
    for (const name of ['tether-identity', 'tether-history']) {
      await new Promise(resolve => {
        const request = indexedDB.deleteDatabase(name)
        request.onsuccess = request.onerror = request.onblocked = () => resolve()
      })
    }
    const root = await navigator.storage.getDirectory()
    await root.removeEntry('incoming', { recursive: true }).catch(() => {})
  })
  await page.reload()
  await page.getByText('No camera?').click()
  await page.waitForSelector('textarea#peer-code')
}

step('Exchanging pairing codes')
const macCode = await mac.locator('p.tabular').first().innerText()
const phoneCode = await phone.locator('p.tabular').first().innerText()
await mac.fill('textarea#peer-code', phoneCode)
await phone.fill('textarea#peer-code', macCode)

for (const page of [mac, phone]) {
  // On the phone the soft keyboard opens on focus and keeps reflowing the page, so
  // clicks land on whatever has shifted under the cursor. A real finger closes it;
  // here we blur and let the layout settle first.
  await page.evaluate(() => document.activeElement?.blur?.())
  await page.waitForTimeout(700)
  await page.getByRole('button', { name: 'Pair with this code' }).click()
}

const safetyOf = page =>
  page.locator('p[aria-label^="Safety code"]').getAttribute('aria-label')
const [macSafety, phoneSafety] = [await safetyOf(mac), await safetyOf(phone)]
console.log(`  mac:   ${macSafety}`)
console.log(`  phone: ${phoneSafety}`)
if (macSafety !== phoneSafety) throw new Error('safety codes differ — pairing is unsafe')
console.log('  ✓ safety codes match')

await mac.getByText('They match').click()
await phone.getByText('They match').click()

step('Waiting for a direct connection')
const started = Date.now()
for (const page of [mac, phone]) {
  await page.waitForFunction(() => document.body.innerText.includes('ms · direct'), {
    timeout: 60_000,
  })
}
const status = await phone.locator('header p.tabular').innerText()
console.log(`  ✓ connected in ${((Date.now() - started) / 1000).toFixed(1)}s — ${status}`)

step('Sending a 5 MB file from the Mac to the phone')
const content = randomBytes(5 * 1024 * 1024)
await mac.locator('input[type=file]').setInputFiles({
  name: 'device-check.bin',
  mimeType: 'application/octet-stream',
  buffer: content,
})
const sheet = mac.getByRole('dialog')
await sheet.getByRole('radio', { name: /Original/ }).check()

const sendStarted = Date.now()
await sheet.getByRole('button', { name: 'Send', exact: true }).click()

const save = phone.getByRole('button', { name: 'Save' })
await save.waitFor({ state: 'visible', timeout: 120_000 })
const seconds = (Date.now() - sendStarted) / 1000
console.log(
  `  ✓ arrived in ${seconds.toFixed(1)}s (${(content.length / 1024 / 1024 / seconds).toFixed(1)} MB/s)`,
)

step('Verifying the bytes actually stored on the phone')
// Android routes downloads through the system download manager, which CDP cannot
// intercept — so hash the file where it really landed, in origin-private storage.
const received = await phone.evaluate(async () => {
  const root = await navigator.storage.getDirectory()
  const incoming = await root.getDirectoryHandle('incoming')

  for await (const [name, handle] of incoming.entries()) {
    if (handle.kind !== 'file') continue
    const file = await handle.getFile()
    const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
    return {
      name,
      size: file.size,
      hash: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join(
        '',
      ),
    }
  }
  return null
})

if (!received) throw new Error('nothing was written to storage on the phone')
console.log(`  stored   ${received.name} (${received.size} bytes)`)
console.log(`  sent     ${sha256(content)}`)
console.log(`  received ${received.hash}`)
if (received.hash !== sha256(content)) throw new Error('the file did not arrive intact')
console.log('  ✓ byte for byte identical')

step('Renaming this Mac and checking the phone picks it up')
await mac.getByRole('button', { name: 'Settings' }).click()
await mac.getByLabel('This device').fill("Alpha's MacBook")
await mac.getByRole('button', { name: 'Rename' }).click()
await mac.getByRole('button', { name: 'Done' }).click()

let sawRename = false
for (let waited = 0; waited < 10; waited += 1) {
  await phone.waitForTimeout(1000)
  if ((await phone.locator('header').innerText()).includes("Alpha's MacBook")) {
    sawRename = true
    break
  }
}
if (!sawRename) throw new Error('the phone never picked up the new name')
console.log('  \u2713 phone now shows "Alpha\u2019s MacBook"')

step('Checking that presence stays honest when the Mac goes away')
await mac.close()
let noticed = false
for (let waited = 0; waited < 30; waited += 2) {
  await phone.waitForTimeout(2000)
  const line = await phone.locator('header p.tabular').innerText()
  // Must be the genuinely-disconnected copy. Merely losing the round-trip number
  // leaves the line reading "connected", which passed this check while the link was
  // still up and made detection look four times faster than it is.
  if (/last seen|not connected|looking for/.test(line)) {
    console.log(`  ✓ phone noticed after about ${waited + 2}s — "${line}"`)
    noticed = true
    break
  }
}
if (!noticed) throw new Error('the phone never noticed the Mac had gone')

await macBrowser.close()
await phoneBrowser.close()
console.log('\nAll device checks passed.')
