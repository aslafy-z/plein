import { test, expect } from './fixtures'

// Cologne: no source has a station there, and no filter can change that.
const COLOGNE = { lat: 50.9384, lng: 6.96 }
const seed = { sourceId: 'auto', onboarded: true, lastPos: COLOGNE, lastFix: COLOGNE }

test.beforeEach(async ({ page }) => {
  await page.route('**/proxy/fr/**', (r) => r.fulfill({ json: { total_count: 0, results: [] } }))
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
})

test.describe('with the automatic source', () => {
  test.use({ seed })

  test('a place without data names the countries covered and offers the search', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText('No prices here.')).toBeVisible()
    await expect(
      page.getByText('Plein covers: mainland France, Spain, Andorra, mainland Portugal, Luxembourg.'),
    ).toBeVisible()
    await expect(page.getByRole('button', { name: 'Adjust filters' })).toHaveCount(0)

    await page.getByRole('button', { name: 'Search a place', exact: true }).click()
    await expect(page.getByPlaceholder('Town, address…')).toBeFocused()
  })
})

test.describe('with one country chosen', () => {
  test.use({ seed: { ...seed, sourceId: 'fr' } })

  test('a place without data names the source, not the countries', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText('No prices here.')).toBeVisible()
    await expect(page.getByText(/^Price source: France/)).toBeVisible()
    await expect(page.getByText(/Plein covers/)).toHaveCount(0)
  })
})
