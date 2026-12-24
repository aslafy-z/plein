import { test, gotoMap } from './fixtures'

// Trial only: measures what red specs could not tell.
type Page = import('@playwright/test').Page
const log = (what: string, v: unknown) => console.log(`PROBE ${what} ${JSON.stringify(v)}`)
const attr = (page: Page) => page.evaluate(() => [Math.round(performance.now()), document.documentElement.dataset.theme])

for (let n = 0; n < 6; n++) test(`theme ${n}`, async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  if (n % 2) await gotoMap(page)
  else await page.goto('/')
  const out = [await attr(page)]
  await page.emulateMedia({ colorScheme: 'dark' })
  for (const wait of [500, 1500, 3000, 5000, 5000]) { await page.waitForTimeout(wait); out.push(await attr(page)) }
  log(`theme ${n % 2 ? 'map awaited' : 'at once'}`, out)
})

for (let n = 0; n < 8; n++) test(`drag ${n}`, async ({ page }) => {
  await gotoMap(page)
  if (n % 2) await page.waitForTimeout(2500)
  await page.evaluate(() => {
    const w = window as unknown as { ev: number[][] }
    w.ev = []
    for (const t of ['pointermove', 'mousemove', 'mouseup']) document.addEventListener(t, (e) => w.ev.push([Math.round(e.timeStamp), Math.round(performance.now()), Math.round((e as MouseEvent).clientX)]), true)
  })
  const x = () => page.evaluate(() => Math.round(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.leaflet-map-pane')!).transform).m41))
  const from = await x()
  await page.mouse.move(255, 240); await page.mouse.down()
  await page.mouse.move(145, 280, { steps: 10 }); await page.mouse.up()
  const out: number[] = []
  for (const w of [0, 500, 1000, 3000]) { await page.waitForTimeout(w); out.push((await x()) - from) }
  log(`drag ${n % 2 ? 'settled' : 'at once'}`, { out, ev: await page.evaluate(() => (window as unknown as { ev: number[][] }).ev) })
})
