import { test, expect, gotoMap, openZoneList, ZONE_HEADING } from './fixtures'

// Pin & dot colors follow the loaded area's price tiers: the « good deal » tier
// (within 1 ct of the cheapest, widened to a quarter of the cheapest→average
// gap) is green — SEVERAL stations at near-identical low prices are all
// highlighted, not just the first — and the priciest tier is tinted orange.
// The collapsed sheet preselects a single station; the list holds the others,
// each with its gap to the cheapest.

test.use({ seed: { sourceId: 'fr', onboarded: true } })

// mean ≈ 1.732 → dealMax ≈ 1.633 (3 deals) ; highMin ≈ 1.820 (2 high)
const PRICES = [1.6, 1.61, 1.62, 1.75, 1.76, 1.77, 1.78, 1.85, 1.85]
const DEALS = 3
const HIGHS = 2

test.beforeEach(async ({ page }) => {
  // Deterministic fr flux around the searched point: a cluster of three
  // near-identical low prices, a mid pack, and two stations hugging the max.
  await page.route('**/proxy/fr/**', async (route) => {
    const where = new URL(route.request().url()).searchParams.get('where') ?? ''
    const m = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(where)
    const lng = m ? parseFloat(m[1]) : 1.44
    const lat = m ? parseFloat(m[2]) : 43.6
    const results = PRICES.map((p, i) => {
      const angle = (2 * Math.PI * i) / PRICES.length
      return {
        id: `e2e-${i}`,
        ville: 'Testville',
        adresse: `${i} rue du Test`,
        geom: { lat: lat + 0.012 * Math.sin(angle), lon: lng + 0.016 * Math.cos(angle) },
        gazole_prix: p.toFixed(3),
      }
    })
    await route.fulfill({ json: { total_count: results.length, results } })
  })
  // Brand enrichment is irrelevant here — keep it deterministic and instant
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await gotoMap(page)
})

test('pin colors follow the price tiers of the zone', async ({ page }) => {
  // Stations this close to each other do not all have room for their price: a
  // dot wears the tier too
  await expect(page.locator('.pin-bubble, .pin-dot')).toHaveCount(PRICES.length)
  await expect(page.locator('.pin-bubble--deal, .pin-dot--deal')).toHaveCount(DEALS)
  await expect(page.locator('.pin-bubble--high, .pin-dot--high')).toHaveCount(HIGHS)
  await expect(page.locator('.pin-bubble--deal').first()).toBeVisible()
})

test('the sheet preselects one station, the expanded list holds the others', async ({
  page,
}) => {
  // Collapsed: a single preselected card — the cheapest of the zone, whose pin
  // wears the drop
  await expect(page.locator('.pin-bubble--recommended')).toHaveText('1.60')
  await expect(page.getByTestId('zone-tag')).toHaveText('cheapest')
  await expect(page.getByText(ZONE_HEADING)).toBeVisible()
  await expect(page.getByText('1.60 €').first()).toBeVisible()

  await openZoneList(page)
  const rows = page.getByTestId('zone-row')
  await expect(page.getByTestId('zone-count')).toHaveText(`${PRICES.length} stations`)
  await expect(rows).toHaveCount(PRICES.length - 1)
  await expect(rows.nth(0).getByTestId('row-note')).toHaveText('+0.01')
  await expect(rows.nth(1).getByTestId('row-note')).toHaveText('+0.02')
})
