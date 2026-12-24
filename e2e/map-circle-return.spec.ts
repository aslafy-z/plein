import { test, expect, phoneOnly, ZONE_HEADING } from './fixtures'
import type { Page } from '@playwright/test'

// Tapping a pin pans the map onto its station, and hopping through two or
// three of them can leave the search circle a viewport or more behind. The
// glide absorbs the leftover circle↔center gap at 35% of the pan distance —
// right for a circle in view, but from that far away it demanded several
// screens of dragging before the zone returned. A gesture that BEGINS with
// the circle's center off screen also decays the gap per frame
// (OFFSET_FAR_DECAY in MapCanvas): the invariant here is that ONE ordinary
// drag brings the circle back around the center, not a sliver of the way.

// A close view: the chain ends 25 km out, where the app stops asking
test.use({ seed: { sourceId: 'fr', onboarded: true, radius: 3 } })

/**
 * Deterministic fr flux: a chain of stations marching north from the opening
 * area every 3 km — however far the pin-hopping has carried the view, the next
 * pin is in sight, and the refetches fired while the circle drags never move it.
 */
async function mockStationChain(page: Page, heading: string | RegExp = ZONE_HEADING) {
  const base = { lat: 43.6047, lng: 1.4442 }
  await page.route('**/proxy/fr/**', async (route) => {
    const results = Array.from({ length: 9 }, (_, i) => ({
      id: `e2e-hop-${i}`,
      ville: 'Testville',
      adresse: `${i} rue du Test`,
      geom: { lat: base.lat + (i === 0 ? 0.5 : i * 3) / 111, lon: base.lng },
      gazole_prix: (1.7 + i * 0.01).toFixed(3),
    }))
    await route.fulfill({ json: { total_count: results.length, results } })
  })
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await page.goto('/')
  await expect(page.getByText(heading)).toBeVisible({ timeout: 15_000 })
}

/**
 * Screen center of the search circle, read off its SVG path. Only valid
 * while the circle is around the view: the renderer clips the path to the
 * viewport (+ a buffer) on moveend, so a far-off circle's box pins to the
 * nearest edge. The far measurements below use the chain's first pin — a
 * DOM marker, immune to clipping — as the zone's proxy instead.
 */
async function circleCenter(page: Page) {
  return page.evaluate(() => {
    const path = document.querySelector('.leaflet-overlay-pane path')
    if (!path) return null
    const r = path.getBoundingClientRect()
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
  })
}

/** What a station draws on the map: its price, or a dot */
const PIN = '[aria-label$="per litre"] :is(.pin-bubble, .pin-dot)'

/** The pin of the station selling at `price` */
const pinOf = (page: Page, price: string) => page.locator(`[aria-label*="${price}\u00a0€"] :is(.pin-bubble, .pin-dot)`)

/** Screen point of the chain's first pin — 0.5 km from the circle center */
async function zonePin(page: Page) {
  const r = await pinOf(page, '1.70')
    .evaluate((el) => el.getBoundingClientRect())
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}

/** A paced drag: one step per frame so the glide gets real move events */
async function drag(page: Page, from: { x: number; y: number }, dx: number, dy: number) {
  const steps = 16
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  for (let i = 1; i <= steps; i++) {
    await page.mouse.move(from.x + (dx * i) / steps, from.y + (dy * i) / steps)
    await page.waitForTimeout(20)
  }
  await page.mouse.up()
}

/**
 * The map holds still: a pin's screen position survives two animation
 * frames. The load auto-fit, the pan-to-station after a tap and the drag
 * inertia all move the pins per frame, and their duration stretches with CI
 * load — a fixed wait measured screen positions mid-flight often enough for
 * the follow-up click to land where a pin used to be.
 */
async function waitForMapSettled(page: Page) {
  await page.waitForFunction(
    (selector) =>
      new Promise<boolean>((resolve) => {
        const pin = document.querySelector(selector)
        if (!pin) return resolve(false)
        const r0 = pin.getBoundingClientRect()
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            const r1 = pin.getBoundingClientRect()
            // width 0 = the pin was re-rendered away between the two reads
            resolve(r1.width > 0 && r1.x === r0.x && r1.y === r0.y)
          }),
        )
      }),
    PIN,
  )
}

test('one drag brings the circle back after pin-hopping away from the zone', async ({ page }) => {
  await mockStationChain(page)
  const stage = await page.locator('.leaflet-container').boundingBox()
  expect(stage).not.toBeNull()
  const cx = stage!.x + stage!.width / 2
  const cy = stage!.y + stage!.height / 2
  const gapToZone = async () => {
    await waitForMapSettled(page)
    const p = await zonePin(page)
    return Math.hypot(p.x - cx, p.y - cy)
  }

  // The opening zoom onto the circle is over once the address names its level.
  // A tap during it selects the station without moving the map, and every
  // later hop would pick that same pin again.
  await page.waitForURL(/[?&]z=/)

  // Hop pins away from the zone: tap the visible pin farthest from the
  // circle until its center has left the viewport by a comfortable margin.
  // Candidates stay inside the map stage, clear of the search pill (top),
  // the sheet/card (bottom) and the map controls (right edge).
  for (let hop = 0; hop < 20 && (await gapToZone()) < 550; hop++) {
    const circle = await zonePin(page)
    const target = await page.evaluate(
      ({ circle, stage, selector }) => {
        let best: { x: number; y: number; d: number; label: string } | null = null
        for (const el of document.querySelectorAll(selector)) {
          const r = el.getBoundingClientRect()
          const x = r.x + r.width / 2
          const y = r.y + r.height / 2
          if (x < stage.x + 16 || x > stage.x + stage.width - 70) continue
          if (y < stage.y + 130 || y > stage.y + stage.height - 300) continue
          const d = circle ? Math.hypot(x - circle.x, y - circle.y) : y
          if (!best || d > best.d) best = { x, y, d, label: /[\d.]+(?=\s€)/.exec(el.closest('[aria-label]')!.getAttribute('aria-label')!)![0] }
        }
        return best
      },
      { circle, stage: stage!, selector: PIN },
    )
    expect(target, 'a pin to hop to must be in view').not.toBeNull()
    // The click goes to the pin ELEMENT, not to the coordinates it was
    // measured at: a pan still in flight cannot turn it into a miss on bare
    // map, nor a label standing over a dot. The chain's prices are pairwise
    // distinct, so the price names exactly one pin. The next measurement (gapToZone in the loop
    // condition) waits out the pan-to-station this tap starts.
    await pinOf(page, target!.label).dispatchEvent('click')
    await expect(page.getByText('Selected station')).toBeVisible()
  }

  const before = await gapToZone()
  expect(before, 'the hops must have left the circle far behind').toBeGreaterThan(550)

  await drag(page, { x: cx, y: cy }, -110, 90)
  await page.waitForTimeout(400)
  await drag(page, { x: cx, y: cy }, 110, -90)
  await page.waitForTimeout(500)
  await waitForMapSettled(page) // drag inertia can outlast the wait on CI

  // The drawn circle (readable again now that it is back in view) must be
  // around the visible center — which sits up to half an inset from the
  // stage center — not merely 35% of two drags closer to it
  const c = await circleCenter(page)
  expect(c).not.toBeNull()
  const after = Math.hypot(c!.x - cx, c!.y - cy)
  expect(after).toBeLessThan(350)
  expect(before - after).toBeGreaterThan(before * 0.6)
})

test.describe('phone', () => {
  phoneOnly('a window opens at the level of the circle, without a zoom')

  test('a pin tapped during the opening zoom brings the map to its station', async ({ page }) => {
    await page.addInitScript(() => {
      const tap = () => {
        const pin = document.querySelector('[aria-label*="1.73"] :is(.pin-bubble, .pin-dot)')
        if (!pin || !document.querySelector('.leaflet-zoom-anim')) return requestAnimationFrame(tap)
        pin.dispatchEvent(new MouseEvent('click', { bubbles: true }))
      }
      requestAnimationFrame(tap)
    })
    await mockStationChain(page, 'Selected station')
    const stage = (await page.locator('.leaflet-container').boundingBox())!
    // 9 km north of the circle, above the middle until the map goes there
    await expect
      .poll(async () => {
        const pin = await pinOf(page, '1.73').boundingBox()
        return pin && Math.abs(pin.y + pin.height / 2 - stage.y - stage.height / 2)
      })
      .toBeLessThan(40)
  })
})
