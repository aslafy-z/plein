import { test, expect, gotoMap, fuelChip } from './fixtures'

// The vehicle profile is not cosmetic: switching to « Motorcycle » applies its presets
// (E10, 15 L tank, 5.0 L/100 km) everywhere — the map chip, the prices
// compared — and survives a reload.

test('the Motorcycle profile applies its fuel, tank and consumption presets', async ({ page }) => {
  await gotoMap(page)
  await page.getByText('Settings', { exact: true }).click()

  await page.getByRole('button', { name: 'Motorcycle', exact: true }).click()
  await expect(page.getByText('15 L', { exact: true })).toBeVisible()
  await expect(page.getByText('5.0 L/100 km', { exact: true })).toBeVisible()

  // Back on the map: fuel followed the profile, prices are E10 prices
  await page.getByText('Map', { exact: true }).click()
  await expect(fuelChip(page, 'E10')).toBeVisible()
  await expect(page.getByText('1.78 €').first()).toBeVisible()

  // The profile is persisted with the settings
  await page.reload()
  await expect(fuelChip(page, 'E10')).toBeVisible({ timeout: 15_000 })
  await page.getByText('Settings', { exact: true }).click()
  await expect(page.getByText('15 L', { exact: true })).toBeVisible()
})

test('changing the default fuel in Settings retargets the whole map', async ({ page }) => {
  await gotoMap(page)
  await page.getByText('Settings', { exact: true }).click()

  await page.getByRole('button', { name: 'E85', exact: true }).click()
  await page.getByText('Map', { exact: true }).click()

  await expect(fuelChip(page, 'E85')).toBeVisible()
  // Cheapest E85 of the zone: Station U at 0.84 €
  await expect(page.getByText('0.84 €').first()).toBeVisible()
})

test('a van sets its tank and its consumption, a motorcycle keeps its own limits', async ({ page }) => {
  await gotoMap(page)
  await page.getByText('Settings', { exact: true }).click()
  const tank = page.getByRole('slider', { name: 'Tank', exact: true })
  const consumption = page.getByRole('slider', { name: 'Average consumption', exact: true })

  await tank.press('End')
  await consumption.press('End')
  await expect(page.getByText('100 L', { exact: true })).toBeVisible()
  await expect(page.getByText('20.0 L/100 km', { exact: true })).toBeVisible()

  // Saved values that high are kept, and the reload stays on this screen
  await page.reload()
  await expect(tank).toHaveValue('100')
  await expect(consumption).toHaveValue('20')

  await page.getByRole('button', { name: 'Motorcycle', exact: true }).click()
  await tank.press('End')
  await consumption.press('End')
  await expect(tank).toHaveValue('30')
  await expect(consumption).toHaveValue('12')
})
