import { test, expect } from './fixtures'

// With no station loaded the filters know nothing of the source, and a brand
// chosen elsewhere can still be taken off.

test.use({
  seed: {
    sourceId: 'fr',
    onboarded: true,
    lastPos: { lat: 43.6047, lng: 1.4442 },
    brandSel: ['TotalEnergies'],
  },
})

test('the filters blame no source, and draw the chosen brand', async ({ page }) => {
  await page.route('**/proxy/fr/**', () => {})
  await page.route('**/brands-fr.json', (route) => route.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.goto('/')
  await page.getByRole('button', { name: /^Filters/ }).click()
  await expect(page.getByRole('heading', { name: 'Brands' })).toBeVisible()
  await expect(page.getByText('The public source does not name the station brands.')).toHaveCount(0)
  const chip = page.getByRole('button', { name: 'TotalEnergies' })
  await expect(chip).toHaveAttribute('aria-pressed', 'true')
  await chip.click()
  await expect(chip).toHaveCount(0)
  await expect(page.getByRole('dialog', { name: 'Filters' }).getByText('All', { exact: true })).toBeVisible()
})
