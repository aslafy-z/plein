import { test, expect, expectTrip } from './fixtures'

// An installed app killed on the road opens on the map again. The trip form
// offers the last trip computed, for a day.

const TRIP = '/route/results?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux&f=sp98&m=price&v=car&t=50&c=6&tp=30&ap=10'
const saved = (page: import('@playwright/test').Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem('plein.settings.v1')!).lastTrip ?? null)

test.use({ seed: { sourceId: 'demo', onboarded: true, fuel: 'diesel' } })

test('the last trip is taken up again from the form, then forgotten', async ({ page }) => {
  await page.goto(TRIP)
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  const address = page.url()
  await expect.poll(() => saved(page)).not.toBeNull()

  await page.goto('/')
  await page.getByRole('button', { name: 'Route', exact: true }).click()
  const row = page.getByTestId('last-trip')
  await expect(row).toContainText('Toulouse → Bordeaux')
  await row.getByRole('button', { name: /Resume/ }).click()
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  await expect(page).toHaveURL(address)

  await page.goto('/route')
  await row.getByRole('button', { name: 'Forget this trip' }).click()
  await expect(row).toBeHidden()
  expect(await saved(page)).toBeNull()
  await page.reload()
  await expect(page.getByTestId('route-endpoint-to')).toBeVisible()
  await expect(row).toBeHidden()
})

test('a destination cleared by mistake comes back at once', async ({ page }) => {
  await page.goto(TRIP)
  await expectTrip(page, 'Toulouse', 'Bordeaux')
  await expect.poll(() => saved(page)).not.toBeNull()
  await page.getByRole('button', { name: 'Clear the destination' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('last-trip')).toContainText('Toulouse → Bordeaux')
})

test.describe('a trip of the day before', () => {
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      lastTrip: { query: TRIP.slice(TRIP.indexOf('?')), at: Date.now() - 25 * 3600_000 },
    },
  })
  test('is not offered', async ({ page }) => {
    await page.goto('/route')
    await expect(page.getByTestId('route-endpoint-to')).toBeVisible()
    await expect(page.getByTestId('last-trip')).toBeHidden()
  })
})
