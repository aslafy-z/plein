import { test, expect, ZONE_HEADING, fuelChip, leaveWelcome, unfold } from './fixtures'

test.use({ seed: { sourceId: 'demo' } })

test('onboarding leads to a live map without location', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByText('Pay a fair price at the pump.')).toBeVisible()

  await leaveWelcome(page)

  await expect(page.getByText('Search a place or a route…')).toBeVisible()
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
})

test('the welcome screen asks for the fuel first', async ({ page }) => {
  await page.goto('/')
  const start = page.getByRole('button', { name: 'Get started' })
  const skip = page.getByRole('button', { name: 'Continue without location' })
  await expect(start).toBeDisabled()
  await expect(start).toHaveAccessibleDescription('Pick your fuel')
  await expect(skip).toBeDisabled()

  await leaveWelcome(page, 'Continue without location', 'E85')
  await expect(fuelChip(page, 'E85')).toBeVisible({ timeout: 15_000 })
  // The answer is kept
  await page.reload()
  await expect(fuelChip(page, 'E85')).toBeVisible({ timeout: 15_000 })
})

test('the welcome screen fits a small phone without scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 640 })
  await page.goto('/')
  await expect(page.getByRole('button', { name: 'Continue without location' })).toBeInViewport({ ratio: 1 })
})

test.describe('with geolocation granted', () => {
  // Geolocated in Lyon — far enough from Toulouse that the demo dataset
  // translates around the user, proving the fix actually drives the map.
  test.use({ geolocation: { latitude: 45.764, longitude: 4.8357 }, permissions: ['geolocation'] })

  test('« Get started » follows the device position to a live map', async ({ page }) => {
    await page.goto('/')
    await leaveWelcome(page, 'Get started')

    await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })

    // Settings reflects the granted permission
    await page.getByText('Settings', { exact: true }).click()
    await unfold(page, 'location')
    await expect(page.getByText('on: the map follows your position')).toBeVisible()
  })
})
