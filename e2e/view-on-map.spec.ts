import { test, expect, fuelChip, phoneOnly } from './fixtures'

// The filters left standing on the map must not hide the station a page sends
// the reader to.

phoneOnly()

const seed = {
  sourceId: 'demo',
  onboarded: true,
  lastPos: { lat: 43.6047, lng: 1.4442 },
  radius: 10,
  brandSel: ['Esso'],
}

test.describe('another brand is chosen', () => {
  test.use({ seed })

  test('« Show on the map » shows the station of the page', async ({ page }) => {
    await page.goto('/station/te')
    await page.getByRole('button', { name: /^Show on the map/ }).click()
    await expect(page.getByText('Selected station')).toBeVisible()
    const card = page.locator('[data-opens-station="te"]')
    await expect(card).toContainText('TotalEnergies · Centre')
    await expect(page.getByRole('button', { name: /^TotalEnergies · Centre, 1\.82/ }).locator('.pin-bubble')).toBeVisible()

    // Another fuel is another question: back to what the filters keep
    await fuelChip(page, 'Diesel').click()
    await page.getByRole('dialog', { name: 'Fuel' }).getByRole('button', { name: /^E10/ }).click()
    await expect(page.getByText('Selected station')).toHaveCount(0)
    await expect(card).toHaveCount(0)
  })
})

test.describe('the fuel is not sold there', () => {
  test.use({ seed: { ...seed, brandSel: [], fuel: 'e85' } })

  test('the card says so', async ({ page }) => {
    await page.goto('/station/mo')
    await page.getByRole('button', { name: /^Show on the map/ }).click()
    const card = page.locator('[data-opens-station="mo"]')
    await expect(card).toContainText('Garage Morel')
    await expect(card.getByTestId('zone-price')).toHaveText('not sold here')
    await expect(page.getByRole('button', { name: 'Garage Morel', exact: true }).locator('.pin-bubble')).toBeVisible()
  })
})
