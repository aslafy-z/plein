import { test, expect, openRouteSheet, closeRouteSheet, gotoMap, pickRoutePlace } from './fixtures'
import type { Page } from '@playwright/test'

// The folded trip sheet says where the stop is and what the plan rests on; the
// open one compares the strategies by what each leads to.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }

async function planBordeaux(page: Page) {
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByText('Recommended stop').first()).toBeVisible({ timeout: 30_000 })
}

test.use({ seed: { sourceId: 'demo', onboarded: true, lastFix: TOULOUSE, startTankPct: 20 } })

test('the folded sheet gives the place of the stop, and the tank a way to the slider', async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name === 'desktop', 'the panel is always open')
  await planBordeaux(page)
  await expect(page.getByTestId('route-lead-where')).toHaveText(
    /^KM \d+ · (no detour|detour \+\d+ min) · (≈ [\d.]+ L|closed on arrival)$/,
  )

  const tank = page.getByTestId('route-lead-tank')
  await expect(tank).toHaveText('Tank 20 %')
  expect((await tank.boundingBox())!.height).toBeGreaterThanOrEqual(44)

  // From a timeline left scrolled down
  await openRouteSheet(page)
  const body = page.getByTestId('route-sheet-body')
  await body.evaluate((el) => el.scrollTo(0, el.scrollHeight))
  await closeRouteSheet(page)
  await tank.click()
  await expect(page.getByRole('slider', { name: 'Tank at departure' })).toBeInViewport()
  expect(await body.evaluate((el) => el.scrollTop)).toBe(0)
})

test('each option says its price and its detour, and shows its own stops', async ({
  page,
}, testInfo) => {
  await planBordeaux(page)
  if (testInfo.project.name !== 'desktop') await openRouteSheet(page)
  const options = page.getByTestId('route-option')
  const count = await options.count()
  expect(count).toBeGreaterThan(1)
  const stops = new Set<string>()
  for (let i = 0; i < count; i++) {
    await options.nth(i).click()
    await expect(options.nth(i)).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByTestId('route-option').and(page.locator('[aria-pressed=true]'))).toHaveCount(1)
    await expect(options.nth(i)).toHaveText(/\d\.\d\d €(no detour|(detour )?\+\d+ min)$/)
    stops.add((await page.getByTestId('plan-stop').allInnerTexts()).join())
  }
  expect(stops.size).toBe(count)
})
