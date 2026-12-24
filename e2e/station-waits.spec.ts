import { test, expect, filtersChip, gotoMap } from './fixtures'
import type { Route } from '@playwright/test'

// Two answers that land after the others: the brands a loyalty discount needs,
// and a country asked again while the map moves.

const PERPIGNAN = { lat: 42.6887, lng: 2.8948 }
const DOWN = { status: 503, json: {} }

const row = (id: number, dLat: number, price: string) => ({
  id: String(66000000 + id),
  ville: 'Testville',
  adresse: `${id} rue du Test`,
  geom: { lat: PERPIGNAN.lat + dLat, lon: PERPIGNAN.lng },
  gazole_prix: price,
})

test.describe('with a loyalty discount', () => {
  test.use({
    seed: {
      sourceId: 'fr',
      onboarded: true,
      lastPos: PERPIGNAN,
      radius: 5,
      brandDiscounts: { TotalEnergies: 5 },
    },
  })

  test('the card waits for the brands before it names a price', async ({ page }) => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    await page.route('**/proxy/fr/**', (r) =>
      r.fulfill({ json: { total_count: 2, results: [row(1, 0, '1.70'), row(2, 0.01, '1.68')] } }),
    )
    await page.route('**/brands-fr.json', async (r) => {
      await held
      await r.fulfill({
        json: { v: 1, labels: ['TotalEnergies'], pois: [[PERPIGNAN.lat, PERPIGNAN.lng, 0]] },
      })
    })
    const answered = page.waitForResponse('**/proxy/fr/**')
    await page.goto('/')
    await answered
    await page.waitForTimeout(500)
    await expect(page.getByTestId('zone-price')).toHaveCount(0)
    release()
    await expect(page.getByTestId('zone-price')).toHaveText('1.65 €')
  })
})

test.describe('with a country down', () => {
  test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: PERPIGNAN, radius: 5 } })

  test('its answer is kept when the circle changes meanwhile', async ({ page }) => {
    await page.clock.install()
    let spain = (r: Route) => r.fulfill(DOWN)
    await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
    await page.route('**/proxy/{ad,pt,osrm,valhalla}/**', (r) => r.fulfill(DOWN))
    await page.route('**/proxy/fr/**', (r) => r.fulfill({ json: { total_count: 1, results: [row(1, 0, '1.70')] } }))
    await page.route('**/proxy/es/**', (r) => spain(r))
    await gotoMap(page)
    const missing = page.getByText(/Spain.*: no answer/)
    await expect(missing).toBeVisible()

    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    spain = async (r) => {
      await held
      await r.fulfill({
        json: { ResultadoConsulta: 'OK', Fecha: '23/12/2026 10:00:00', ListaEESSPrecio: [] },
      })
    }
    const asked = page.waitForRequest('**/proxy/es/**')
    await page.clock.runFor(60_000)
    await asked
    await filtersChip(page).click()
    await page.locator('input[type=range]').fill('8')
    await page.clock.runFor(1_000)
    await page.getByText(/^Show \d+ stations?$/).click()
    await expect(page.getByText('8\u00a0km radius')).toBeVisible()
    release()
    await expect(missing).toHaveCount(0)
  })
})
