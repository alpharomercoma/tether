// Design review helper: drives two real contexts through pairing and captures each
// screen. Not part of the test suite — this exists so the UI can be looked at.
import { mkdir } from 'node:fs/promises'
import { chromium } from 'playwright'

const BASE = process.env.BASE ?? 'http://localhost:5199'
const OUT = process.env.OUT ?? './shots'
const phone = { width: 420, height: 860 }

await mkdir(OUT, { recursive: true })

const browser = await chromium.launch()
const mac = await browser.newContext({ viewport: { width: 900, height: 700 } })
const pho = await browser.newContext({ viewport: phone })

const macPage = await mac.newPage()
const phoPage = await pho.newPage()

await macPage.goto(BASE)
await phoPage.goto(BASE)
await phoPage.screenshot({ path: `${OUT}/1-pair.png` })
await macPage.getByText('No camera?').click()
await phoPage.getByText('No camera?').click()
await macPage.waitForSelector('textarea#peer-code')
await phoPage.waitForSelector('textarea#peer-code')

console.log('captured pair screen')

const macCode = await macPage.locator('p.tabular').first().innerText()
const phoCode = await phoPage.locator('p.tabular').first().innerText()

await macPage.fill('textarea#peer-code', phoCode)
await phoPage.fill('textarea#peer-code', macCode)
await macPage.getByRole('button', { name: 'Pair with this code' }).click()
await phoPage.getByRole('button', { name: 'Pair with this code' }).click()

await phoPage.waitForSelector('text=Do these match')
await phoPage.screenshot({ path: `${OUT}/2-safety.png` })
console.log('captured safety check')

await macPage.click('text=They match')
await phoPage.click('text=They match')

await phoPage.waitForSelector('textarea[placeholder=Message]')
await phoPage.screenshot({ path: `${OUT}/3-chat-empty.png` })
console.log('captured empty chat')

// Wait for the two to actually find each other through the relay.
await phoPage.waitForFunction(
  () => document.body.innerText.includes('ms · direct'),
  { timeout: 45_000 },
)

for (const [page, text] of [
  [macPage, 'sending you the build log now'],
  [phoPage, 'got it — running it on the device'],
  [macPage, 'any luck?'],
]) {
  await page.fill('textarea[placeholder=Message]', text)
  await page.click('button[aria-label=Send]')
  await page.waitForTimeout(400)
}

await phoPage.waitForTimeout(800)
await phoPage.screenshot({ path: `${OUT}/4-chat.png` })
await macPage.screenshot({ path: `${OUT}/5-chat-desktop.png` })
console.log('captured chat, connected')

// And the honest-presence case: kill one side, the other must say so.
await macPage.close()
await phoPage.waitForTimeout(11000)
await phoPage.screenshot({ path: `${OUT}/6-chat-disconnected.png` })
console.log('captured disconnected state')

await browser.close()
