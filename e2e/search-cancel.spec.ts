import { test, expect, openRouteSheet, phoneOnly, pickRoutePlace } from './fixtures'

// The phone's search covers the screen: leaving it is a cancel, even with
// something typed.

phoneOnly()

test.use({
  seed: {
    sourceId: 'demo',
    onboarded: true,
    lastFix: { lat: 43.6047, lng: 1.4442 },
    startTankPct: 20,
  },
})

test('leaving the search half typed keeps the trip', async ({ page }) => {
  await page.goto('/route')
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  const start = page.getByTestId('route-start-trip')
  await expect(start).toBeVisible({ timeout: 30_000 })

  const destination = page.getByRole('button', { name: 'Destination', exact: true })
  const input = page.getByRole('dialog', { name: 'Destination' }).getByRole('textbox')
  for (const leave of [
    () => page.goBack(),
    () => page.getByRole('button', { name: 'Close the search' }).click(),
  ]) {
    await destination.click()
    await input.fill('Ly')
    await leave()
    await expect(input).toHaveCount(0)
    await expect(destination).toHaveText('Bordeaux centre')
    await expect(start).toBeVisible()
  }
  await openRouteSheet(page)
  await expect(page.getByText(/L to buy/).first()).toBeVisible()
})

test('the search key confirms a text too short to search', async ({ page }) => {
  await page.goto('/route')
  const destination = page.getByRole('button', { name: 'Destination', exact: true })
  await destination.click()
  const input = page.getByRole('dialog', { name: 'Destination' }).getByRole('textbox')
  await input.fill('Eu')
  await input.press('Enter')
  await expect(input).toHaveCount(0)
  await expect(destination).toHaveText('Eu')
})
