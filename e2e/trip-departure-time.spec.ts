import { test, expect, openRouteSheet } from './fixtures'
import type { Page } from '@playwright/test'

// What a departure time moves is unit-tested (selectors, routeUrl). This checks
// the control on the demo data: at half past two the staffed pumps are shut.

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastFix: { lat: 43.6047, lng: 1.4442 },
    startTankPct: 20,
  },
})

const TRIP = '/route/results?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux'
const field = (page: Page) => page.getByLabel(/^Leave at another time/)
const words = (page: Page) => page.getByTestId('depart-time')

/** Today's date on the browser's clock */
const today = (page: Page) =>
  page.evaluate(() => {
    const d = new Date()
    const two = (n: number) => String(n).padStart(2, '0')
    return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`
  })

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(await page.evaluate(() => new Date().setHours(2, 30, 0, 0)))
})

test('leaving later changes the stops, not the trip, and ✕ comes back to now', async ({ page }) => {
  await page.goto(TRIP)
  await expect(page.getByTestId('route-start-trip')).toBeVisible()
  await openRouteSheet(page)
  const stops = page.getByTestId('plan-stop')
  await expect(words(page)).toHaveText('now')
  await expect(stops.first()).toBeVisible()
  const atNight = await stops.allInnerTexts()

  await field(page).click()
  await expect(words(page)).toHaveText('3:00 AM')
  await page.keyboard.press('Escape')

  const day = await today(page)
  await field(page).fill(`${day}T09:00`)
  await expect(words(page)).toHaveText('9:00 AM')
  await expect(page).toHaveURL(new RegExp(`[?&]h=${day}T09:00`))
  await expect.poll(() => stops.allInnerTexts()).not.toEqual(atNight)
  await expect(page.getByTestId('route-arrival')).toContainText(/1[0-2]:\d\d (AM|PM)/)
  await expect(page.locator('.route-line')).toHaveCount(1)

  await page.getByRole('button', { name: 'Leave now' }).click()
  await expect(words(page)).toHaveText('now')
  await expect.poll(() => stops.allInnerTexts()).toEqual(atNight)
  await expect(page).not.toHaveURL(/[?&]h=/)
})

test('a link opens on its time of departure, and on now once it has gone by', async ({ page }, info) => {
  const day = await today(page)
  const lead = page.getByTestId('route-lead-departure')
  await page.goto(`${TRIP}&h=${day}T09:00`)
  await expect(page.getByTestId('route-start-trip')).toBeVisible()
  await expect(lead).toHaveText(info.project.name === 'mobile' ? ['9:00 AM'] : [])
  await openRouteSheet(page)
  await expect(words(page)).toHaveText('9:00 AM')

  await page.goto(`${TRIP}&h=${day}T01:00`)
  await openRouteSheet(page)
  await expect(words(page)).toHaveText('now')
  await expect(lead).toHaveCount(0)
})

test('the form has it too', async ({ page }) => {
  await page.goto('/route')
  await expect(words(page)).toHaveText('Leave now')
  await field(page).fill(`${await today(page)}T09:00`)
  await expect(words(page)).toHaveText('Leave 9:00 AM')
})

test('the cross is a finger high, and the field ends where it begins', async ({ page }) => {
  await page.goto('/route')
  await field(page).fill(`${await today(page)}T09:00`)
  const cross = (await page.getByRole('button', { name: 'Leave now' }).boundingBox())!
  const picker = (await field(page).boundingBox())!
  expect(cross.height).toBeGreaterThanOrEqual(44)
  expect(cross.width).toBeGreaterThanOrEqual(32)
  expect(picker.x + picker.width).toBeLessThanOrEqual(cross.x + 0.5)
})
