import { test, expect, openZoneList, ZONE_HEADING } from './fixtures'
import type { Page } from '@playwright/test'

// The tag beside the card's price compares the shown station to the cheapest
// of the search circle. A selected pin keeps its card even when the circle
// holds no station (pins are deliberately not radius-limited): with no zone to
// compare with, or a station outside it, there is no tag.

test.use({ seed: { sourceId: 'fr', onboarded: true } })

/** Deterministic fr flux: one station per (price, distance north) pair */
async function mockStations(page: Page, pins: { price: number; km: number }[]) {
  await page.route('**/proxy/fr/**', async (route) => {
    const where = new URL(route.request().url()).searchParams.get('where') ?? ''
    const m = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(where)
    const lng = m ? parseFloat(m[1]) : 1.44
    const lat = m ? parseFloat(m[2]) : 43.6
    const results = pins.map((p, i) => ({
      id: `e2e-delta-${i}`,
      ville: 'Testville',
      adresse: `${i} rue du Test`,
      geom: { lat: lat + p.km / 111, lon: lng },
      gazole_prix: p.price.toFixed(3),
    }))
    await route.fulfill({ json: { total_count: results.length, results } })
  })
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await page.goto('/')
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
}

/** Select a station by the price its pin announces. The event goes straight to
    the pin: a dot may lie under the label of a cheaper station. */
async function selectPin(page: Page, price: string) {
  await page.getByRole('button', { name: `${price} per litre` }).dispatchEvent('click')
  await expect(page.getByText('Selected station')).toBeVisible()
}

/** Shrink the search circle to 1 km — the selection survives it */
async function shrinkRadius(page: Page) {
  await page.getByText(/^Filters · \d+$/).click()
  const slider = page.locator('input[type=range]')
  await slider.fill('1')
  await expect(slider).toHaveValue('1')
  await page.getByText(/^Show \d+ stations?$/).click()
  await expect(page.getByText('Selected station')).toBeVisible()
}

test('an empty circle leaves the selected card without a tag', async ({ page }) => {
  // Both stations sit beyond the 1 km circle the test shrinks to
  await mockStations(page, [
    { price: 1.9, km: 2 },
    { price: 1.67, km: 3 },
  ])
  await expect(page.getByTestId('zone-tag')).toHaveText('cheapest')

  await selectPin(page, '1.90 €')
  await expect(page.getByTestId('zone-tag')).toHaveText('+0.23')

  await shrinkRadius(page)
  // The card still shows the selected station, WITHOUT a tag
  await expect(page.getByText('1.90 €', { exact: true })).toBeVisible()
  await expect(page.getByTestId('zone-tag')).toHaveCount(0)
})

test('a station selected outside the circle has no tag either', async ({ page }) => {
  await mockStations(page, [
    { price: 1.95, km: 0.5 }, // stays in the 1 km circle
    { price: 1.67, km: 3 }, // selected, then left outside it
  ])
  await selectPin(page, '1.67 €')
  await expect(page.getByTestId('zone-tag')).toHaveText('cheapest')

  await shrinkRadius(page)
  // The circle is not empty anymore (the 1.95 station is in it) but the
  // selected station is no longer part of that zone
  await expect(page.getByText('1.67 €', { exact: true })).toBeVisible()
  await expect(page.getByTestId('zone-tag')).toHaveCount(0)
})
