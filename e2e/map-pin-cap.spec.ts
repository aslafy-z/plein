import type { Page } from '@playwright/test'
import { test, expect, gotoMap } from './fixtures'

// Dense areas: a station of the search circle wears its price when the label
// covers no better station, 15 at most; the rest are small dots (still
// tappable). Selecting a dot promotes it to a full price pin. Which labels fit
// is unit-tested (src/lib/pinLabels.test.ts).

test.use({ seed: { sourceId: 'fr', onboarded: true } })

const FAR = 4 // the FAR cheapest stations sit OUTSIDE the 5 km circle
const NEAR = 18 // stations inside the circle, all pricier than the far ones
const TOTAL = FAR + NEAR
const CAP = 15

test.beforeEach(async ({ page }) => {
  // Deterministic fr flux: prices strictly increase with the index, and the
  // cheapest FAR stations are placed ~7 km out — beyond the default 5 km
  // radius but inside the fetched area — so the circle-priority is observable.
  await page.route('**/proxy/fr/**', async (route) => {
    const where = new URL(route.request().url()).searchParams.get('where') ?? ''
    const m = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(where)
    const lng = m ? parseFloat(m[1]) : 1.44
    const lat = m ? parseFloat(m[2]) : 43.6
    const results = Array.from({ length: TOTAL }, (_, i) => {
      const far = i < FAR
      const angle = far ? (Math.PI / 2) * (1 + 2 * i) : (2 * Math.PI * i) / NEAR
      const dLat = far ? 0.063 * Math.sin(angle) : 0.035 * Math.sin(angle)
      const dLng = far ? 0.085 * Math.cos(angle) : 0.045 * Math.cos(angle)
      return {
        id: `e2e-${i}`,
        ville: 'Testville',
        adresse: `${i} rue du Test`,
        geom: { lat: lat + dLat, lon: lng + dLng },
        gazole_prix: (1.6 + i * 0.01).toFixed(2),
      }
    })
    await route.fulfill({ json: { total_count: TOTAL, results } })
  })
  // Brand enrichment is irrelevant here — keep it deterministic and instant
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await gotoMap(page)
})

/** Pairs of price labels lying on each other */
const overlaps = (page: Page) =>
  page.evaluate(() => {
    const boxes = [...document.querySelectorAll('.pin-bubble')].map((b) => b.getBoundingClientRect())
    let n = 0
    boxes.forEach((a, i) =>
      boxes.slice(i + 1).forEach((b) => {
        if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) n++
      }),
    )
    return n
  })

test('a dense zone labels its cheapest without covering, the rest are dots', async ({ page }) => {
  const bubbles = page.locator('.pin-bubble')
  const dots = page.locator('.pin-dot')
  await expect(page.locator('.pin-bubble--recommended')).toHaveCount(1)
  await expect.poll(async () => (await bubbles.count()) + (await dots.count())).toBe(TOTAL)
  await expect.poll(() => bubbles.count()).toBeGreaterThan(1)
  expect(await bubbles.count()).toBeLessThanOrEqual(CAP)
  await expect.poll(() => overlaps(page)).toBe(0)

  // The map's cheapest stations sit OUTSIDE the circle and get no label
  for (let i = 0; i < FAR; i++) {
    const price = (1.6 + i * 0.01).toFixed(2)
    await expect(page.locator('.pin-bubble', { hasText: price })).toHaveCount(0)
  }

  // Tapping a dot selects the station and promotes it to a full price pin. A
  // dearer dot may lie under a label: take the last one that is reachable.
  await expect(async () => {
    const n = await dots.count()
    for (let i = n - 1; i >= 0; i--) {
      try {
        await dots.nth(i).click({ timeout: 1000 })
        return
      } catch {
        /* covered by a price label — try the one below */
      }
    }
    throw new Error('every dot is covered by a label — none is tappable')
  }).toPass()
  await expect(page.getByText('Selected station')).toBeVisible()
  await expect(page.locator('.pin-bubble[style*="2px solid"]')).toHaveCount(1)
})

test('zooming in gives a price to every station that has room for it', async ({ page }) => {
  await expect(page.locator('.pin-bubble--recommended')).toHaveCount(1)

  // Zoom well into the circle (native double-click zoom): far fewer than CAP
  // zone stations stay in view
  const stage = await page.locator('.leaflet-container').first().boundingBox()
  if (!stage) throw new Error('map container not found')
  for (let i = 0; i < 5; i++) {
    await page.mouse.dblclick(stage.x + stage.width / 2, stage.y + stage.height / 2)
    await page.waitForTimeout(500)
  }

  // The visible part of the circle is now the zone, and its few stations are
  // far apart: no dot is left in sight
  await expect
    .poll(
      () =>
        page.evaluate(() => {
          const stage = document.querySelector('.leaflet-container')!.getBoundingClientRect()
          const inView = (el: Element) => {
            const r = el.getBoundingClientRect()
            return r.right > stage.left && r.left < stage.right && r.bottom > stage.top && r.top < stage.bottom
          }
          return {
            dots: [...document.querySelectorAll('.pin-dot')].filter(inView).length,
            bubbles: [...document.querySelectorAll('.pin-bubble')].filter(inView).length,
          }
        }),
      { timeout: 8000 },
    )
    .toMatchObject({ dots: 0 })
})

test('only the pins in view or near it are in the page', async ({ page }) => {
  const pins = page.locator('.leaflet-marker-icon[data-pin]')
  await expect(pins).toHaveCount(TOTAL)

  const stage = (await page.locator('.leaflet-container').first().boundingBox())!
  const x = stage.x + stage.width / 2
  const y = stage.y + stage.height / 2
  for (let i = 0; i < 5; i++) {
    await page.mouse.dblclick(x, y)
    await page.waitForTimeout(500)
  }
  await expect.poll(() => pins.count()).toBeLessThan(TOTAL / 2)

  // One drag, the button still down, longer than the margin around the view
  const shown = () => pins.evaluateAll((els) => els.map((el) => (el as HTMLElement).dataset.pin).sort().join())
  for (let i = 0; i < 2; i++) await page.mouse.wheel(0, 200).then(() => page.waitForTimeout(500))
  const before = await shown()
  // Clear of the notices over the map and of their touch area
  const from = stage.y + 200
  await page.mouse.move(x, from)
  await page.mouse.down()
  for (let i = 1; i <= 20; i++) await page.mouse.move(x, from + (stage.height * i) / 20)
  await expect.poll(shown).not.toBe(before)
  await page.mouse.up()
})
