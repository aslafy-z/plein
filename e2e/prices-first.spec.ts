import { test, expect } from './fixtures'

// The price is what the app is opened for: it shows as soon as the circle is
// known, and the names, the brands and the farther stations join it.

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }

test.use({ seed: { sourceId: 'fr', onboarded: true, lastPos: TOULOUSE, radius: 5 } })

const row = (id: number, dLat: number, price: string) => ({
  id: String(31000000 + id),
  ville: 'Toulouse',
  adresse: `${id} rue du Test`,
  geom: { lat: TOULOUSE.lat + dLat, lon: TOULOUSE.lng },
  gazole_prix: price,
})

const BRANDS = {
  v: 1,
  labels: ['Avia'],
  pois: [[TOULOUSE.lat, TOULOUSE.lng, 0]],
}

test('the price does not wait for the brand index', async ({ page }) => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await page.route('**/proxy/fr/**', (r) =>
    r.fulfill({ json: { total_count: 1, results: [row(1, 0, '1.61')] } }),
  )
  await page.route('**/brands-fr.json', async (r) => {
    await held
    await r.fulfill({ json: BRANDS })
  })
  await page.goto('/')

  await expect(page.locator('.pin-bubble').first()).toContainText('1.61')
  await expect(page.getByText('Station · Toulouse').first()).toBeVisible()
  release()
  await expect(page.getByText('Avia').first()).toBeVisible()
})

test.describe('with more stations than one page holds', () => {
  /** A hundred stations, `stepDeg` of latitude apart, then a farther one */
  const answer = (stepDeg: number, offset: string | null) => ({
    total_count: 101,
    results:
      offset === '100'
        ? [row(101, stepDeg * 101, '1.50')]
        : Array.from({ length: 100 }, (_, i) => row(i + 1, stepDeg * (i + 1), '1.61')),
  })

  for (const { name, stepDeg, early } of [
    { name: 'the first page shows alone when it covers the circle', stepDeg: 0.0006, early: true },
    { name: 'the card waits when the circle goes past the first page', stepDeg: 0.0001, early: false },
  ]) {
    test(name, async ({ page }) => {
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
      await page.route('**/proxy/fr/**', async (r) => {
        const offset = new URL(r.request().url()).searchParams.get('offset')
        if (offset === '100') await held
        await r.fulfill({ json: answer(stepDeg, offset) })
      })
      const second = page.waitForRequest((r) => r.url().includes('offset=100'))
      await page.goto('/')
      await second
      const card = page.getByText(/^The (cheapest|best choice)/).first()
      if (early) await expect(card).toBeVisible()
      else {
        await page.waitForTimeout(500)
        await expect(card).toHaveCount(0)
      }
      release()
      await expect(card).toBeVisible()
    })
  }
})
