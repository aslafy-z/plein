import { test, expect, openRouteSheet, closeRouteSheet, fuelChip, gotoMap, pickRoutePlace, settled } from './fixtures'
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
    /^KM\s\d+ · (no detour|detour \+\d+\smin) · (≈ [\d.]+\sL|closed on arrival)$/,
  )

  const tank = page.getByTestId('route-lead-tank')
  await expect(tank).toHaveText('Tank 20 %')
  expect(Math.round((await tank.boundingBox())!.height)).toBeGreaterThanOrEqual(44)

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
    await expect(options.nth(i)).toHaveText(/\d\.\d\d\s€(no detour|(detour )?\+\d+\smin)$/)
    stops.add((await page.getByTestId('plan-stop').allInnerTexts()).join())
  }
  expect(stops.size).toBe(count)
})

for (const locale of ['fr', 'en', 'es', 'ca', 'pt']) {
  test.describe(`three options in ${locale}`, () => {
    test.use({ seed: { sourceId: 'demo', onboarded: true, locale } })

    test('hold side by side on a narrow phone', async ({ page }, testInfo) => {
      test.skip(testInfo.project.name === 'desktop', 'the panel is wider than a phone')
      await page.setViewportSize({ width: 360, height: 740 })
      await page.goto(
        '/route/results?a=43.6047,1.4442&al=Capitole&d=44.8378,-0.5792&dl=Bordeaux&f=diesel&t=30&c=9&tp=15',
      )
      const options = page.getByTestId('route-option')
      await expect(options).toHaveCount(3, { timeout: 30_000 })
      await page.evaluate(() => document.fonts.ready)
      const over = await options.evaluateAll((els) =>
        els.flatMap((el) =>
          [...el.children].filter((line) => line.scrollWidth > line.clientWidth).map((l) => l.textContent),
        ),
      )
      expect(over).toEqual([])
    })
  })
}

test('the fuel changes from the trip, with the lowest price along it', async ({ page }) => {
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  const list = page.getByRole('dialog', { name: 'Fuel' })
  // Without a trip, the names alone
  await fuelChip(page, 'Diesel').click()
  await expect(list.getByRole('button', { name: 'E10', exact: true })).toBeVisible()
  await expect(list.getByText(/€|lowest/)).toHaveCount(0)
  await page.keyboard.press('Escape')

  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByText('Recommended stop').first()).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
  const fuel = fuelChip(page, 'Diesel')
  expect(Math.round((await fuel.boundingBox())!.height)).toBeGreaterThanOrEqual(44)
  await fuel.click()
  await expect(list.getByText('lowest along the trip')).toBeVisible()
  await settled(list)
  await list.getByRole('button', { name: /^E10 [\d.]+\s€$/ }).click()

  await expect(list).toHaveCount(0)
  await expect(fuelChip(page, 'E10')).toBeVisible()
  // Still the trip, planned again
  await expect(page.getByTestId('route-start-trip')).toBeVisible()
  await expect(page.getByText('Recommended stop').first()).toBeVisible({ timeout: 30_000 })
})
