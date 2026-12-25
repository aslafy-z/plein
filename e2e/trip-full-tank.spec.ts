import { test, expect, openRouteSheet, DESKTOP_MIN_WIDTH } from './fixtures'
import type { Page } from '@playwright/test'

// A trip that leaves a cheap country needs no stop, and would do well to fill
// up before the border all the same.

const FROM = [1.734, 42.544]
const TO = [1.4442, 43.6047]
const at = (t: number) => [FROM[0] + (TO[0] - FROM[0]) * t, FROM[1] + (TO[1] - FROM[1]) * t]
const station = (id: string, ville: string, t: number, gazole_prix: string) => ({
  id,
  ville,
  adresse: '1 rue du Test',
  geom: { lat: at(t)[1], lon: at(t)[0] },
  gazole_prix,
})

async function gotoTrip(page: Page) {
  const results = [
    station('09000001', "L'Hospitalet", 0.03, '1.46'),
    station('31000001', 'Pins-Justaret', 0.92, '1.84'),
  ]
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/valhalla/**', (r) => r.fulfill({ status: 503, json: {} }))
  await page.route('**/proxy/osrm/table/**', (r) => r.fulfill({ status: 503, json: {} }))
  await page.route('**/proxy/osrm/route/**', (r) =>
    r.fulfill({
      json: {
        code: 'Ok',
        routes: [{
          distance: 156_000,
          duration: 7800,
          geometry: { type: 'LineString', coordinates: Array.from({ length: 101 }, (_, i) => at(i / 100)) },
        }],
      },
    }),
  )
  await page.route('**/proxy/fr/**', (r) => r.fulfill({ json: { total_count: results.length, results } }))
  await page.goto(
    `/route/results?a=${FROM[1]},${FROM[0]}&al=Pas+de+la+Casa&d=${TO[1]},${TO[0]}&dl=Toulouse&f=diesel&tp=50&t=50&c=6.5&ap=10`,
  )
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
}

test.use({ seed: { sourceId: 'fr', onboarded: true, fuel: 'diesel' } })

test('a full tank before the border is proposed, and one tap adds it', async ({ page }) => {
  await gotoTrip(page)
  const tip = /^Fill up at KM\s5: ≈\s10\s€ less than on arrival/
  if (page.viewportSize()!.width < DESKTOP_MIN_WIDTH) {
    await expect(page.getByText(tip).first()).toBeVisible()
  }
  await openRouteSheet(page)
  await expect(page.getByTestId('plan-direct')).toContainText('No fuel stop needed')
  await expect(page.getByTestId('full-tank-tip')).toHaveText(tip)

  await page.getByTestId('full-tank-tip').click()
  const stop = page.getByTestId('plan-stop')
  await expect(stop).toContainText(/≈ 26\sL to fill up · 37\.\d\d\s€/)
  await expect(page.getByTestId('stop-full-tank')).toHaveText(/^Full tank: ≈\s10\s€ less than on arrival$/)
  await expect(page.getByTestId('full-tank-tip')).toHaveCount(0)
})
