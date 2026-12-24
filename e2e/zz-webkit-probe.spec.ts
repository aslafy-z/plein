import { test, gotoMap } from './fixtures'

// Trial only: measures what three red specs could not tell.
const log = (what: string, v: unknown) => console.log(`PROBE ${what} ${JSON.stringify(v)}`)

test('theme', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'light' })
  await page.goto('/')
  await page.evaluate(() => {
    const w = window as unknown as { seen: string[]; q: MediaQueryList }
    w.seen = []
    w.q = matchMedia('(prefers-color-scheme: light)')
    w.q.addEventListener('change', () => w.seen.push('change ' + w.q.matches))
  })
  await page.emulateMedia({ colorScheme: 'dark' })
  for (const wait of [200, 2000, 4000]) {
    await page.waitForTimeout(wait)
    log('theme', await page.evaluate(() => ({ seen: (window as unknown as { seen: string[] }).seen, matches: matchMedia('(prefers-color-scheme: light)').matches, attr: document.documentElement.dataset.theme, vt: typeof document.startViewTransition, vis: document.visibilityState })))
  }
})

for (const settle of [0, 3000]) test(`arrow ${settle}`, async ({ page }) => {
  await gotoMap(page)
  await page.waitForTimeout(settle)
  await page.locator('.leaflet-container').first().focus()
  await page.evaluate(() => {
    const w = window as unknown as { ev: unknown[]; s: number[][] }
    w.ev = []; w.s = []
    for (const t of ['keydown', 'keyup', 'blur', 'focusout']) window.addEventListener(t, (e) => w.ev.push([t, Math.round(performance.now()), (e as KeyboardEvent).key, (e as KeyboardEvent).repeat]), true)
    const pane = document.querySelector('.leaflet-map-pane')!
    const read = (ts: number) => { w.s.push([Math.round(ts), Math.round(performance.now()), Math.round(new DOMMatrixReadOnly(getComputedStyle(pane).transform).m41)]); requestAnimationFrame(read) }
    requestAnimationFrame(read)
  })
  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(600)
  await page.keyboard.up('ArrowRight')
  await page.waitForTimeout(1500)
  log(`arrow ${settle}`, await page.evaluate(() => { const w = window as unknown as { ev: unknown[]; s: number[][] }; return { ev: w.ev, frames: w.s.length, first: w.s.slice(0, 25), last: w.s.at(-1) } }))
})

test('inertia', async ({ page }) => {
  await gotoMap(page)
  await page.waitForTimeout(2000)
  const x = () => page.evaluate(() => Math.round(new DOMMatrixReadOnly(getComputedStyle(document.querySelector('.leaflet-map-pane')!).transform).m41))
  const from = await x()
  await page.mouse.move(255, 240); await page.mouse.down()
  await page.mouse.move(145, 280, { steps: 10 }); await page.mouse.up()
  const out: number[] = []
  for (const w of [0, 300, 1000, 3000]) { await page.waitForTimeout(w); out.push((await x()) - from) }
  log('drag of -110 px moved', out)
})

for (let n = 0; n < 8; n++) test(`tab ${n}`, async ({ page }) => {
  await gotoMap(page)
  const look = () => page.evaluate(() => {
    const b = document.querySelector('[data-sheet-body]') as HTMLElement | null
    const a = document.activeElement as HTMLElement
    return [Math.round(performance.now()), b?.inert, !!b?.contains(a), Math.round(b?.parentElement?.getBoundingClientRect().top ?? -1), a.tagName + ' ' + (a.getAttribute('aria-label') ?? a.textContent ?? '').slice(0, 30)]
  })
  const out = [await look()]
  for (let i = 0; i < 10; i++) { await page.keyboard.press('Shift+Tab'); out.push(await look()) }
  log(`tab ${n}`, out)
})
