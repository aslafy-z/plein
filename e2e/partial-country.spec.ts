import { test, expect, openRouteSheet, closeRouteSheet, pickRoutePlace } from './fixtures'
import type { Page, Route } from '@playwright/test'

// « Automatic » asks every country in reach. One of them down must cost its own
// stations only: the others are shown, the missing one is named, and nothing
// keeps the hole for a complete answer.

const PERPIGNAN = { lat: 42.6887, lng: 2.8948 }
const TOULOUSE = { lat: 43.6045, lng: 1.4442 }
const MADRID = { lat: 40.4168, lng: -3.7038 }

const DOWN = { status: 503, json: {} }

const frStation = (at: { lat: number; lng: number }) => ({
  json: {
    total_count: 1,
    results: [
      {
        id: '66000001',
        ville: 'Testville',
        adresse: '1 rue du Test',
        geom: { lat: at.lat, lon: at.lng },
        gazole_prix: '1.70',
      },
    ],
  },
})

/** France answers with one station, Spain is down until `recover()` */
async function stubSources(page: Page, at: { lat: number; lng: number }) {
  let spain = (r: Route) => r.fulfill(DOWN)
  await page.route('**/brands-fr.json', (r) => r.fulfill({ json: { v: 1, labels: [], pois: [] } }))
  await page.route('**/proxy/{ad,pt,osrm,valhalla}/**', (r) => r.fulfill(DOWN))
  await page.route('**/proxy/fr/**', (r) => r.fulfill(frStation(at)))
  await page.route('**/proxy/es/**', (r) => spain(r))
  return {
    recover() {
      spain = (r) =>
        r.fulfill({
          json: { ResultadoConsulta: 'OK', Fecha: '23/12/2026 10:00:00', ListaEESSPrecio: [] },
        })
    },
  }
}

const notice = (page: Page) => page.getByTestId('fallback-banner')

test.describe('around Perpignan', () => {
  test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: PERPIGNAN } })

  test('the French stations stay, Spain is named and asked again', async ({ page }) => {
    const sources = await stubSources(page, PERPIGNAN)
    await page.goto('/')
    await expect(page.getByText(/^The (cheapest|best choice)/).first()).toBeVisible()
    await expect(notice(page)).toContainText(/Spain.*: no answer/)

    // A reload does not take the stored area for a complete one
    const asked = page.waitForRequest('**/proxy/es/**')
    await page.reload()
    await asked
    await expect(notice(page)).toContainText(/Spain.*: no answer/)

    sources.recover()
    await notice(page).getByRole('button', { name: 'Retry' }).click()
    await expect(page.getByText(/Spain.*: no answer/)).toHaveCount(0)
    await expect(page.getByText(/^The (cheapest|best choice)/).first()).toBeVisible()
  })
})

test.describe('while the app stays open', () => {
  test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: PERPIGNAN } })

  test('only the missing country is asked again, less and less often', async ({ page }) => {
    await page.clock.install()
    const sources = await stubSources(page, PERPIGNAN)
    await page.goto('/')
    await expect(notice(page)).toContainText(/Spain.*: no answer/)

    const asked = { fr: 0, es: 0 }
    page.on('request', (r) => {
      if (r.url().includes('/proxy/fr/')) asked.fr++
      if (r.url().includes('/proxy/es/')) asked.es++
    })
    const minutes = async (n: number) => {
      const before = asked.es
      for (let i = 0; i < n; i++) await page.clock.runFor(60_000)
      await page.evaluate(() => fetch('/robots.txt').catch(() => null))
      return asked.es - before
    }
    // One round asks for each Spanish province in reach
    const round = await minutes(1)
    expect(round).toBeGreaterThan(0)
    expect(await minutes(1)).toBe(0)
    expect(await minutes(1)).toBe(round)
    expect(await minutes(3)).toBe(0)
    expect(asked.fr).toBe(0)

    sources.recover()
    await minutes(1)
    await expect(page.getByText(/Spain.*: no answer/)).toHaveCount(0)
    expect(asked.fr).toBe(0)
    await expect(page.getByText(/^The (cheapest|best choice)/).first()).toBeVisible()
  })
})

test.describe('with a loyalty discount', () => {
  test.use({
    seed: {
      sourceId: 'auto',
      onboarded: true,
      lastPos: PERPIGNAN,
      brandDiscounts: { TotalEnergies: 5 },
    },
  })

  test('the country that comes back does not take it off a second time', async ({ page }) => {
    await page.clock.install()
    const sources = await stubSources(page, PERPIGNAN)
    await page.route('**/brands-fr.json', (r) =>
      r.fulfill({
        json: { v: 1, labels: ['TotalEnergies'], pois: [[PERPIGNAN.lat, PERPIGNAN.lng, 0]] },
      }),
    )
    await page.goto('/')
    await expect(notice(page)).toContainText(/Spain.*: no answer/)
    await expect(page.getByTestId('zone-price')).toHaveText('1.65 €')

    sources.recover()
    await page.clock.runFor(60_000)
    await expect(page.getByText(/Spain.*: no answer/)).toHaveCount(0)
    await expect(page.getByTestId('zone-price')).toHaveText('1.65 €')
  })
})

test.describe('in Figueres', () => {
  const FIGUERES = { lat: 42.2667, lng: 2.9619 }

  test.describe('with no station in the circle', () => {
    test.use({ seed: { sourceId: 'auto', onboarded: true, lastPos: FIGUERES, radius: 5 } })

    test('the country is to blame, not the filters', async ({ page }) => {
      await stubSources(page, { lat: 42.463, lng: 2.865 })
      await page.goto('/')
      await expect(page.getByText(/Spain.*: no answer\. No station known in this area/)).toBeVisible()
      await expect(page.getByText('No station matches')).toHaveCount(0)
    })
  })

  test.describe('with a station the filters leave out', () => {
    test.use({
      seed: { sourceId: 'auto', onboarded: true, lastPos: FIGUERES, radius: 5, serviceTags: ['carWash'] },
    })

    test('the filters are to blame', async ({ page }) => {
      await stubSources(page, FIGUERES)
      await page.goto('/')
      await expect(page.getByText('No station matches').first()).toBeVisible()
    })
  })
})

test.describe('on the way to Madrid', () => {
  test.use({
    seed: { sourceId: 'auto', onboarded: true, lastFix: TOULOUSE, lastPos: TOULOUSE, startTankPct: 20 },
  })

  test('the plan is incomplete, not impossible', async ({ page }) => {
    const via = { lat: 43.4, lng: 1.1 }
    await stubSources(page, via)
    await page.route('**/proxy/osrm/route/**', (r) =>
      r.fulfill({
        json: {
          code: 'Ok',
          routes: [
            {
              distance: 1_800_000,
              duration: 60_000,
              geometry: {
                coordinates: [TOULOUSE, via, MADRID].map((p) => [p.lng, p.lat]),
              },
            },
          ],
        },
      }),
    )
    await page.goto(`/route/results?d=${MADRID.lat},${MADRID.lng}&dl=Madrid`)
    await openRouteSheet(page)
    await expect(page.getByTestId('corridor-missing')).toContainText(/Not enough stations found\. .*Spain.*: no answer/)
    await expect(page.getByTestId('plan-infeasible')).toHaveCount(0)
    await expect(page.getByText('Not enough range for this trip')).toHaveCount(0)
  })

  test.describe('then somewhere else', () => {
    test.use({
      seed: {
        sourceId: 'auto',
        onboarded: true,
        lastFix: TOULOUSE,
        lastPos: TOULOUSE,
        startTankPct: 20,
        searchHistory: [{ label: 'Figueres', sublabel: 'Girona', point: { lat: 42.2667, lng: 2.9619 } }],
      },
    })

    test('the country cannot be asked again while the next trip is computed', async ({ page }) => {
      const via = { lat: 43.4, lng: 1.1 }
      await stubSources(page, via)
      let release = () => {}
      let asked = 0
      await page.route('**/proxy/osrm/route/**', async (r) => {
        // Asked about ferries, since the points of this line are far apart
        if (r.request().url().includes('steps=true')) return r.fulfill({ json: { code: 'Ok', routes: [] } })
        const next = ++asked > 1
        if (next) await new Promise<void>((resolve) => (release = resolve))
        await r.fulfill({
          json: {
            code: 'Ok',
            routes: [
              {
                distance: next ? 250_000 : 1_800_000,
                duration: 60_000,
                geometry: { coordinates: [TOULOUSE, via, MADRID].map((p) => [p.lng, p.lat]) },
              },
            ],
          },
        })
      })
      await page.goto(`/route/results?d=${MADRID.lat},${MADRID.lng}&dl=Madrid`)
      await openRouteSheet(page)
      const missing = page.getByTestId('corridor-missing')
      await expect(missing.getByRole('button', { name: 'Try again' })).toBeVisible()

      await closeRouteSheet(page)
      await pickRoutePlace(page, 'to', 'Figueres', 'Figueres')
      await expect.poll(() => asked).toBe(2)
      await openRouteSheet(page)
      await expect(missing).toBeVisible()
      await expect(missing.getByRole('button')).toHaveCount(0)

      release()
      await expect(page.getByText(/250\skm ·/).first()).toBeVisible()
      await expect(missing.getByRole('button', { name: 'Try again' })).toBeVisible()
    })
  })
})
