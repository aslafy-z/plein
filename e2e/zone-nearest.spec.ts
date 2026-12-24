import { test, expect } from './fixtures'

// An empty circle names the nearest station and widens to it in one tap.
// Demo data: the nearest LPG pump is in L'Union, 6.1 km from the center.

const T = { lat: 43.6047, lng: 1.4442 }

test.describe('stations around, none with the fuel', () => {
  test.use({ seed: { sourceId: 'demo', onboarded: true, lastPos: T, fuel: 'lpg', radius: 5 } })

  test('names the nearest one and widens to it', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('zone-nearest')).toHaveText('Nearest LPG: 1.02 €, ≈ 6.1 km')
    await page.getByRole('button', { name: 'Widen to 7 km' }).click()
    await expect(page.getByText('7\u00a0km radius')).toBeVisible()
    await expect(page.getByText(/^The (cheapest|best choice)/)).toBeVisible()
  })
})

test.describe('no station at all in the circle', () => {
  test.use({ seed: { sourceId: 'demo', onboarded: true, lastPos: T, fuel: 'lpg', radius: 5, brandSel: ['Avia'] } })

  test('offers no radius when none reaches a station', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText('No station matches your filters.')).toBeVisible()
    await expect(page.getByTestId('zone-nearest')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Adjust filters' })).toBeVisible()
  })
})

test.describe('a small circle between stations', () => {
  test.use({
    seed: { sourceId: 'demo', onboarded: true, lastPos: { lat: 43.635, lng: 1.42 }, fuel: 'diesel', radius: 1 },
  })

  test('offers both the radius and the filters', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByText('No station matches your filters.')).toBeVisible()
    await expect(page.getByTestId('zone-nearest')).toContainText('Nearest Diesel')
    await expect(page.getByRole('button', { name: 'Adjust filters' })).toBeVisible()
    await page.getByRole('button', { name: /^Widen to \d+\skm$/ }).click()
    await expect(page.getByText(/^The (cheapest|best choice)/)).toBeVisible()
  })
})
