import { test, expect, desktopOnly } from './fixtures'

// A station link opened by someone whose last area is elsewhere. The source
// answers by area, like the real flux: the station only exists in the answers
// for its own surroundings, or when it is asked for by id.

const LYON = { lat: 45.764, lng: 4.8357 }
const PATH = '/station/fr-31000009'

const row = (id: string, lat: number, lon: number, adresse: string) => ({
  id,
  ville: 'Ville',
  adresse,
  geom: { lat, lon },
  gazole_prix: '1.750',
})
const TOULOUSE_ROW = row('31000009', 43.61, 1.4442, '9 rue de Toulouse')
const LYON_ROW = row('69000001', 45.764, 4.8357, '1 rue de Lyon')

test.use({ seed: { sourceId: 'fr', onboarded: true, lastPos: LYON } })

/** Ids the page asked for one by one, in order */
let askedIds: string[]

test.beforeEach(async ({ page }) => {
  askedIds = []
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await page.route('**/proxy/fr/**', (route) => {
    const where = new URL(route.request().url()).searchParams.get('where') ?? ''
    const byId = /id in \(([^)]*)\)/.exec(where)
    if (byId) askedIds.push(byId[1])
    const results = byId
      ? byId[1] === '31000009'
        ? [TOULOUSE_ROW]
        : []
      : where.includes('POINT(1.4')
        ? [TOULOUSE_ROW]
        : [LYON_ROW]
    return route.fulfill({ json: { total_count: results.length, results } })
  })
})

const fiche = (page: import('@playwright/test').Page) =>
  page.getByText('9 rue de Toulouse', { exact: false }).first()

test('a link carrying the position opens the station, and so does a reload', async ({ page }) => {
  await page.goto(`${PATH}?ll=43.61,1.4442`)
  await expect(fiche(page)).toBeVisible({ timeout: 15_000 })
  expect(new URL(page.url()).pathname).toBe(PATH)
  await expect.poll(() => new URL(page.url()).searchParams.get('ll')).toBe('43.61,1.4442')

  await page.reload()
  await expect(fiche(page)).toBeVisible({ timeout: 15_000 })
  expect(new URL(page.url()).pathname).toBe(PATH)
  expect(askedIds).toEqual([])
})

test('an older link without a position finds the station by its id', async ({ page }) => {
  await page.goto(PATH)
  await expect(fiche(page)).toBeVisible({ timeout: 15_000 })
  expect(askedIds).toEqual(['31000009'])
  // The address now carries the position, so a reload or a copied address
  // opens the right area directly
  await expect.poll(() => new URL(page.url()).searchParams.get('ll')).toBe('43.61,1.4442')
})

test('a station the source does not know says so and opens the map', async ({ page }) => {
  await page.goto('/station/fr-99999999')
  await expect(page.getByText('Station not found')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => new URL(page.url()).pathname).toBe('/')
})

test('a station the source cannot be asked for says so and opens the map', async ({ page }) => {
  // The area answers, the question about this one station does not get through
  await page.route('**/proxy/fr/**', (route) =>
    /id in \(/.test(new URL(route.request().url()).searchParams.get('where') ?? '')
      ? route.fulfill({ json: null })
      : route.fallback(),
  )
  await page.goto(PATH)
  await expect(page.getByText('The station cannot be loaded right now')).toBeVisible({ timeout: 15_000 })
  await expect.poll(() => new URL(page.url()).pathname).toBe('/')
})

test.describe('left while it loads', () => {
  // On a phone the loading page covers the navigation
  desktopOnly()

  test('leaving the page before the station is known keeps the map where it is', async ({ page }) => {
    let answer = () => {}
    const held = new Promise<void>((resolve) => (answer = resolve))
    let asked = false
    const areas: string[] = []
    await page.route('**/proxy/fr/**', async (route) => {
      const where = new URL(route.request().url()).searchParams.get('where') ?? ''
      if (/id in \(/.test(where)) {
        asked = true
        await held
      } else areas.push(where)
      return route.fallback()
    })

    await page.goto(PATH)
    await expect.poll(() => asked, { timeout: 15_000 }).toBe(true)
    await page.getByText('Favorites', { exact: true }).first().click({ timeout: 5_000 })
    await expect.poll(() => new URL(page.url()).pathname).toBe('/favorites')

    const answered = page.waitForResponse((r) =>
      /id in \(/.test(new URL(r.url()).searchParams.get('where') ?? ''),
    )
    answer()
    await answered
    // Longer than the debounce before a new area is fetched
    await page.waitForTimeout(1_000)
    expect(areas.filter((w) => w.includes('POINT(1.4'))).toEqual([])
  })
})
