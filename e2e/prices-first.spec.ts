import { test, expect, filtersChip } from './fixtures'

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
  const nearest = (stepDeg: number) =>
    Array.from({ length: 100 }, (_, i) => row(i + 1, stepDeg * (i + 1), '1.61'))
  const farthest = (stepDeg: number) => row(101, stepDeg * 101, '1.50')

  for (const { name, stepDeg, early } of [
    { name: 'the first page shows alone when it covers the circle', stepDeg: 0.0006, early: true },
    { name: 'the card waits when the circle goes past the first page', stepDeg: 0.0001, early: false },
  ]) {
    test(name, async ({ page }) => {
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
      await page.route('**/proxy/fr/**', async (r) => {
        // The first page, then the whole disc
        if (r.request().url().includes('/exports/')) {
          await held
          await r.fulfill({ json: [...nearest(stepDeg), farthest(stepDeg)] })
        } else await r.fulfill({ json: { total_count: 101, results: nearest(stepDeg) } })
      })
      const second = page.waitForRequest((r) => r.url().includes('/exports/'))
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

test.describe('widening the circle past the first page', () => {
  for (const rest of ['is on its way', 'has failed'] as const) {
    test(`names no station while the rest ${rest}`, async ({ page }) => {
      let release!: () => void
      const held = new Promise<void>((resolve) => (release = resolve))
      let down = rest === 'has failed'
      await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
      await page.route('**/proxy/fr/**', async (r) => {
        const offset = new URL(r.request().url()).searchParams.get('offset')
        if (offset === '100') {
          if (down) return r.fulfill({ status: 503, body: '' })
          await held
          return r.fulfill({ json: { total_count: 101, results: [row(101, 0.08, '1.50')] } })
        }
        await r.fulfill({
          json: {
            total_count: 101,
            results: Array.from({ length: 100 }, (_, i) => row(i + 1, 0.0006 * (i + 1), '1.61')),
          },
        })
      })
      await page.goto('/')
      const card = page.getByText(/^The (cheapest|best choice)/).first()
      await expect(card).toBeVisible()
      if (down) await expect(page.locator('[data-stations-error="source"]')).toBeAttached()

      await filtersChip(page).click()
      await page.locator('input[type=range]').fill('12')
      await page.getByText(/^Show \d+ stations?$/).click()
      await expect(page.getByText('< 12 km')).toBeVisible()

      await expect(card).toHaveCount(0)
      if (down) {
        await expect(page.getByText('The stations for this area could not be loaded.')).toBeVisible()
        down = false
        await page.getByRole('button', { name: 'Retry' }).last().click()
      } else {
        await expect(page.getByText('Looking for stations around you…')).toBeVisible()
      }
      release()
      await expect(card).toBeVisible()
      await expect(page.locator('.pin-bubble', { hasText: '1.50' })).toBeVisible()
    })
  }
})

test.describe('near a border', () => {
  const PERPIGNAN = { lat: 42.6887, lng: 2.8948 }
  test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: PERPIGNAN, radius: 3 } })

  test('the first page of a country stays when its next one fails', async ({ page }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
    await page.route('**/proxy/{ad,pt,osrm,valhalla}/**', (r) => r.fulfill({ status: 503, json: {} }))
    await page.route('**/proxy/es/**', (r) =>
      r.fulfill({
        json: {
          ResultadoConsulta: 'OK',
          Fecha: '23/12/2026 10:00:00',
          ListaEESSPrecio: [
            {
              IDEESS: '1',
              Latitud: '42,480000',
              'Longitud (WGS84)': '2,890000',
              Rótulo: 'TEST',
              Municipio: 'Testvila',
              'Precio Gasoleo A': '1,500',
            },
          ],
        },
      }),
    )
    await page.route('**/proxy/fr/**', async (r) => {
      if (new URL(r.request().url()).searchParams.get('offset') === '100') {
        await held
        return r.fulfill({ status: 503, body: '' })
      }
      await r.fulfill({
        json: {
          total_count: 101,
          results: Array.from({ length: 100 }, (_, i) => ({
            ...row(i + 1, 0, '1.61'),
            geom: { lat: PERPIGNAN.lat + 0.0006 * (i + 1), lon: PERPIGNAN.lng },
          })),
        },
      })
    })
    await page.goto('/')
    const card = page.getByText(/^The (cheapest|best choice)/).first()
    await expect(card).toBeVisible()
    release()
    await expect(page.getByTestId('fallback-banner')).toContainText('France: no answer')
    await expect(card).toBeVisible()
  })
})
