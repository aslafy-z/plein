import { test, expect, gotoMap } from './fixtures'

// The tier scale is computed over ALL the stations drawn on the map (the
// whole loaded area), not just the search circle. A sparse circle used to
// degenerate the scale: one lone station inside it made min = max = mean,
// so every pin on screen within 1 ct of its price turned green — and a
// small pan flipped the same stations between red and green.
// In-zone stations keep one privilege: the circle's cheapest (± 1 ct) is
// always a « good deal », without repainting out-of-circle pins.

test.use({ seed: { sourceId: 'fr', onboarded: true } })

// In the circle (default radius 5 km): a single station at 2.05.
// Out of the circle but on the map (~11 km away): 1.80/1.81 (deals),
// 1.90 (mid) and 2.10 (high).
// Area-wide: mean = 1.932 → dealMax ≈ 1.833 ; highMin ≈ 2.058.
// Circle-only stats would instead make EVERY price ≤ 2.06 a « deal ».
const NEAR = [2.05]
const FAR = [1.8, 1.81, 1.9, 2.1]

test.beforeEach(async ({ page }) => {
  await page.route('**/proxy/fr/**', async (route) => {
    const where = new URL(route.request().url()).searchParams.get('where') ?? ''
    const m = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(where)
    const lng = m ? parseFloat(m[1]) : 1.44
    const lat = m ? parseFloat(m[2]) : 43.6
    const station = (p: number, i: number, latOff: number, lngOff: number) => ({
      id: `e2e-area-${p}-${i}`,
      ville: 'Testville',
      adresse: `${i} rue du Test`,
      geom: { lat: lat + latOff, lon: lng + lngOff },
      gazole_prix: p.toFixed(3),
    })
    const results = [
      ...NEAR.map((p, i) => station(p, i, 0.002, 0.002)),
      // ~0.1° ≈ 11 km: outside the 5 km circle, inside the loaded area
      ...FAR.map((p, i) => station(p, i, 0.1, 0.02 * i)),
    ]
    await route.fulfill({ json: { total_count: results.length, results } })
  })
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await gotoMap(page)
})

test('a lone station in the circle does not turn the whole map green', async ({ page }) => {
  // Only the circle's station has room to say its price; the others are dots
  await expect(page.locator('.pin-bubble')).toHaveCount(NEAR.length)
  await expect(page.locator('.pin-dot')).toHaveCount(FAR.length)

  // Tiers judged on the whole map, PLUS the zone floor: the two area-wide
  // bargains and the circle's own cheapest — the card's station — are green
  await expect(page.locator('.pin-dot--deal')).toHaveCount(2)
  await expect(page.locator('.pin-bubble--deal', { hasText: '2.05' })).toHaveCount(1)

  // The out-of-circle mid pack must NOT inherit the lone station's scale, and
  // the area's priciest station keeps its orange tint
  await expect(page.locator('.pin-dot--high')).toHaveCount(1)
})

test('a lone station has no list under its card, and no tag', async ({ page }) => {
  await expect(page.getByText('2.05 €').first()).toBeVisible()
  await expect(page.getByTestId('zone-tag')).toHaveCount(0)
  await expect(page.getByTestId('zone-list')).toHaveCount(0)
  await expect(page.getByRole('button', { name: /list of stations/ })).toHaveCount(0)
})
