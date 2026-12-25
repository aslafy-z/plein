import { test, expect, expectTrip, openRouteSheet } from './fixtures'
import type { Page } from '@playwright/test'

// The stops added by hand are in the address of the trip: a page loaded again
// (a phone drops it behind the navigation app), a trip taken up again and a
// shared one all keep them.

const TRIP =
  '/route/results?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux&f=diesel&m=balanced&v=car&t=50&c=6.5&tp=100&ap=10'

test.use({ seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel' } })

const stops = (page: Page) => page.getByTestId('plan-stop')
const stopsInAddress = (page: Page) => new URL(page.url()).searchParams.get('s')

async function openTrip(page: Page, url = TRIP) {
  await page.goto(url)
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
}

/** The full tank needs no stop: the one in the plan is the one added */
async function addStop(page: Page, count: number) {
  await page.getByRole('button', { name: /^Add .+ to the trip$/ }).first().click()
  await expect(stops(page)).toHaveCount(count)
}

test('a stop added stays when the page is loaded again, one removed does not come back', async ({ page }) => {
  await openTrip(page)
  await expect(stops(page)).toHaveCount(0)
  await addStop(page, 1)
  await expect.poll(() => stopsInAddress(page)).not.toBeNull()

  await page.reload()
  await openRouteSheet(page)
  await expect(stops(page)).toHaveCount(1, { timeout: 30_000 })
  await expect(stops(page)).toContainText('Kept')

  await stops(page).getByRole('button', { name: /^Kept: / }).click()
  await expect(stops(page)).toHaveCount(0)
  await expect.poll(() => stopsInAddress(page)).toBeNull()
  await page.reload()
  await expect(page.getByTestId('route-start-trip')).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
  await expect(page.getByTestId('plan-direct')).toBeVisible()
  await expect(stops(page)).toHaveCount(0)
})

test('a station the trip does not have leaves its address', async ({ page }) => {
  await openTrip(page, `${TRIP}&s=fr-99999999`)
  await expect(page.getByTestId('plan-direct')).toBeVisible()
  await expect.poll(() => stopsInAddress(page)).toBeNull()
})

test('the last trip comes back with its stop', async ({ page }) => {
  await openTrip(page)
  await addStop(page, 1)
  const lastTrip = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).lastTrip?.query ?? '')
  await expect.poll(lastTrip).toContain('&s=')

  await page.goto('/route')
  await page.getByTestId('last-trip').getByRole('button', { name: /Resume/ }).click()
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  await openRouteSheet(page)
  await expect(stops(page)).toHaveCount(1, { timeout: 30_000 })
})

test('Back leaves the trip at once, whatever was added', async ({ page }) => {
  await page.goto('/favorites')
  await expect(page).toHaveURL(/\/favorites/)
  await openTrip(page)
  await addStop(page, 1)
  await addStop(page, 2)
  await expect.poll(() => stopsInAddress(page)).toContain(',')
  await page.goBack()
  await expect(page).toHaveURL(/\/favorites/)
})
