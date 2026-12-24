// Keyboard navigation runs on its own animation-frame loop (lib/mapKeyboard):
// holding an arrow glides the map instead of stepping it, and +/- land on a
// whole zoom level. Leaflet's own handler moved one 80 px step per keypress
// and ignored every key pressed while that step animated.
import { test, expect, gotoMap, mapZoom } from './fixtures'

type Sample = { t: number; x: number; y: number }

/** Records the map pane's own transform — what a frame-by-frame pan moves */
async function recordPane(page: import('@playwright/test').Page) {
  await page.evaluate(() => {
    const pane = document.querySelector('.leaflet-map-pane') as HTMLElement
    const samples: { t: number; x: number; y: number }[] = []
    const w = window as unknown as { __pane: typeof samples; __paneRaf: number }
    w.__pane = samples
    const read = () => {
      const m = new DOMMatrixReadOnly(getComputedStyle(pane).transform)
      samples.push({ t: performance.now(), x: m.m41, y: m.m42 })
      w.__paneRaf = requestAnimationFrame(read)
    }
    read()
  })
}

async function stopRecording(page: import('@playwright/test').Page): Promise<Sample[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __pane: Sample[]; __paneRaf: number }
    cancelAnimationFrame(w.__paneRaf)
    return w.__pane
  })
}

test.beforeEach(async ({ page }) => {
  await gotoMap(page)
  // The map takes the keyboard the moment it holds the focus — a click does
  // it in the app, `focus()` here so no pin can be hit on the way
  await page.locator('.leaflet-container').first().focus()
})

test('a held arrow glides the map instead of stepping it', async ({ page }) => {
  await recordPane(page)
  await page.keyboard.down('ArrowRight')
  await page.waitForTimeout(600)
  const released = await page.evaluate(() => performance.now())
  await page.keyboard.up('ArrowRight')
  await page.waitForTimeout(300)
  const samples = await stopRecording(page)

  const xs = samples.map((s) => s.x)
  // 600 ms of hold cover several screens' worth of Leaflet's 80 px step
  expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThan(250)

  // …and they cover it CONTINUOUSLY: once the map is going, every frame drawn
  // until the release moves it. A stepped handler leaves runs of still frames
  // where it waits for the next keypress. A single one is no gap: the pan
  // moves by whole pixels, and a very short frame may not reach one. Counted in frames and not in milliseconds or
  // frames per second, which only say how busy the machine is: the sampler
  // and the pan share the main thread.
  const held = samples.filter((s) => s.t < released)
  const start = held.findIndex((s, i) => i > 0 && s.x !== held[i - 1].x)
  const gliding = held.slice(start)
  expect(start).toBeGreaterThan(0)
  expect(gliding.length).toBeGreaterThan(2)
  const still = gliding.map((s, i) => i > 0 && s.x === gliding[i - 1].x)
  expect(still.filter((s, i) => s && still[i - 1])).toEqual([])
})

test('a tap on + zooms exactly one whole level', async ({ page }) => {
  const before = await mapZoom(page)
  await page.keyboard.down('+')
  await page.keyboard.up('+')

  await expect(async () => {
    expect(await mapZoom(page)).toBe(before + 1)
  }).toPass()
})

test('holding + zooms further, and still lands on a whole level', async ({ page }) => {
  const before = await mapZoom(page)
  await page.keyboard.down('+')
  // Two levels take 0.7 s; a slow runner drops part of the time held
  await page.waitForTimeout(1200)
  await page.keyboard.up('+')

  await expect(async () => {
    const after = await mapZoom(page)
    expect(after).toBeGreaterThanOrEqual(before + 2)
    expect(Number.isInteger(after)).toBe(true)
  }).toPass()
})
