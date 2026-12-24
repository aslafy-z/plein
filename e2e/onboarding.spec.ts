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
  // Neither looks ready to press
  const look = (el: Element) => {
    const { backgroundColor, color, boxShadow } = getComputedStyle(el)
    return { backgroundColor, color, boxShadow }
  }
  expect(await skip.evaluate(look)).toEqual(await start.evaluate(look))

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

  test.describe('from a real source', () => {
    test.use({ seed: { sourceId: 'fr' } })

    test('nothing is asked behind the welcome screen, then only the area of the user', async ({ page }) => {
      const asked: string[] = []
      await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
      await page.route('**/proxy/{osrm,valhalla}/**', (r) => r.fulfill({ status: 503, json: {} }))
      await page.route('**/proxy/fr/**', (r) => {
        asked.push(/POINT\(([^)]+)\)/.exec(new URL(r.request().url()).searchParams.get('where') ?? '')?.[1] ?? '')
        return r.fulfill({
          json: {
            total_count: 1,
            results: [
              { id: '69000001', ville: 'Testville', adresse: '1 rue du Test', geom: { lat: 45.765, lon: 4.836 }, gazole_prix: '1.70' },
            ],
          },
        })
      })
      await page.goto('/')
      await expect(page.getByText('Pay a fair price at the pump.')).toBeVisible()
      // Longer than the wait for a position once the map is open
      await page.waitForTimeout(5_000)
      expect(asked).toEqual([])

      await leaveWelcome(page, 'Get started')
      await expect(page.getByText(/^The (cheapest|best choice)/).first()).toBeVisible()
      expect(asked.length).toBeGreaterThan(0)
      for (const point of asked) expect(point).toMatch(/^4\.8\d* 45\.7/)
    })
  })
})
