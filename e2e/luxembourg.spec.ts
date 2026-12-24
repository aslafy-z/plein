import { test, expect, openZoneList } from './fixtures'

// Luxembourg has one price per fuel, set by the state: every station carries
// it with its label, and none is named the cheapest for it.

const CITY = { lat: 49.6117, lng: 6.13 }
test.use({ seed: { sourceId: 'lu', onboarded: true, lastPos: CITY, lastFix: CITY } })

test('the maximum price is said once for the list, on the card and on the page', async ({ page }) => {
  await page.route('**/proxy/lu/**', (route) => {
    const product = /E5302/.test(route.request().url()) ? 'DIE' : 'SP95'
    return route.fulfill({
      body: `MOTOR_ENERGY,TIME_PERIOD,OBS_VALUE\n${product},2026-01-02,1.745\n`,
    })
  })
  await page.goto('/')
  await expect(page.getByTestId('zone-price')).toHaveText('1.75 €', { timeout: 15_000 })
  await expect(page.getByTestId('price-maximum').first()).toHaveText('maximum price')
  await expect(page.getByTestId('zone-tag')).toHaveText('nearest')

  await openZoneList(page)
  const row = page.locator('[data-station-id^="lu-"]').nth(1)
  await expect(page.getByTestId('zone-count')).toHaveText(/^\d+ stations · maximum price$/)
  await expect(row).toContainText('1.75 €')
  await expect(row).not.toContainText('maximum price')
  await row.click()
  await expect(page.getByTestId('lead-fuel')).toContainText('maximum price')
  await expect(page.getByTestId('lead-gap')).toHaveCount(0)
  await expect(page.getByText('STATEC (lustat.statec.lu)')).toBeVisible()
})
