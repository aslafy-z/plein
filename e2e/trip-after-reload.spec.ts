import { test, expect, expectTrip, openRouteSheet } from './fixtures'

// A phone drops a page in the background and loads it again later. The trip
// left behind a station's page is then only in the address of its entry.

const TRIP = '/route/results?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux&f=sp98&m=price&v=car&t=50&c=6&tp=30&ap=10'
const savedFuel = (page: import('@playwright/test').Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).fuel)

test.use({ seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel' } })

test('Back from a stop loaded again finds the trip as it was', async ({ page }) => {
  await page.goto(TRIP)
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  const address = page.url()
  await openRouteSheet(page)
  await page.locator('[data-opens-station]').first().click()
  await expect(page).toHaveURL(/\/station\//)

  await page.reload()
  await expect(page.getByTestId('lead-fuel')).toBeVisible()
  await page.goBack()
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  await expect(page).toHaveURL(address)
  // The fuel of a trip somebody sent is not the reader's
  expect(await savedFuel(page)).toBe('diesel')
})

test('a fuel chosen after the reload is the one the trip comes back with', async ({ page }) => {
  await page.goto(TRIP)
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page).toHaveURL(/\/settings/)

  await page.reload()
  await page.getByRole('button', { name: 'E85', exact: true }).click()
  await page.goBack()
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  await expect(page).toHaveURL(/[?&]f=e85&/)
  expect(await savedFuel(page)).toBe('e85')
})
