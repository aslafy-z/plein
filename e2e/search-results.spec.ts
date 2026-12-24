import { test, expect, gotoMap, phoneOnly, desktopOnly, GEOPF_ADDRESS, GEOPF_POI } from './fixtures'

// The place search used to show whatever fitted, capped at a handful of rows.
// Geocoders return a dozen candidates: the panel keeps them all behind a
// scroll, and ranks localities above streets and house numbers — someone
// looking for cheap fuel means the town, not the street of the same name.
//
// Where they are shown is the arrangement's call: a dropdown attached under
// the bar on a window, the whole screen on a phone.

test.use({
  seed: { sourceId: 'fr', onboarded: true, lastPos: { lat: 43.6047, lng: 1.4442 } },
})

const feature = (label: string, type: string) => ({
  geometry: { coordinates: [1.4442, 43.6047] },
  properties: { label, context: '31, Haute-Garonne, Occitanie', type },
})

// Deliberately upside down: the street first, then addresses, the town last.
const BAN_FEATURES = [
  feature('Rue de Bayonne', 'street'),
  ...Array.from({ length: 8 }, (_, i) => feature(`${i + 1} rue de Bayonne`, 'housenumber')),
  feature('Bayonne', 'municipality'),
]

test.beforeEach(async ({ page }) => {
  await page.route('**/proxy/fr/**', (route) =>
    route.fulfill({
      json: {
        total_count: 1,
        results: [
          {
            id: 'e2e-1',
            ville: 'Toulouse',
            adresse: '1 rue du Test',
            geom: { lat: 43.606, lon: 1.446 },
            gazole_prix: '1.70',
          },
        ],
      },
    }),
  )
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
  await page.route(GEOPF_ADDRESS, (route) =>
    route.fulfill({ json: { type: 'FeatureCollection', features: BAN_FEATURES } }),
  )
})

test.describe('window', () => {
  desktopOnly('the dropdown attached under the bar is the desktop arrangement')

  test('the suggestion list floats over the chips instead of pushing them', async ({ page }) => {
    await gotoMap(page)
    await page.getByLabel('Search for a place').click()
    const chip = page.getByRole('button', { name: /Filters/ })
    const before = await chip.boundingBox()

    await page.getByPlaceholder('Town, address…').fill('Bayonne')
    const list = page.getByTestId('search-suggestions')
    await expect(list.getByRole('button', { name: /Directions to/ }).first()).toBeVisible({
      timeout: 10_000,
    })

    // The list is an overlay: nothing under the bar may move when it appears
    expect(await chip.boundingBox()).toEqual(before)
  })

  test('the dropdown is capped and scrolls instead of covering the map', async ({ page }) => {
    await gotoMap(page)
    await page.getByLabel('Search for a place').click()
    await page.getByPlaceholder('Town, address…').fill('Bayonne')

    const list = page.getByTestId('search-suggestions')
    await expect(list.getByRole('button', { name: /Directions to/ }).first()).toBeVisible({
      timeout: 10_000,
    })
    const metrics = await list.evaluate((el) => ({
      overflow: el.scrollHeight - el.clientHeight,
      height: el.clientHeight,
    }))
    expect(metrics.overflow).toBeGreaterThan(0)
    expect(metrics.height).toBeLessThanOrEqual(320)
  })
})

test.describe('phone', () => {
  phoneOnly('the full-screen search is a phone arrangement — a window keeps its map')

  // A dropdown floating over the map is the wrong shape once the keyboard
  // takes half the screen: it showed one result and a half, over a map nobody
  // could use anyway. The phone gives the search the whole screen instead.
  test('the search takes the screen and the list fills it', async ({ page, viewport }) => {
    await gotoMap(page)
    await page.getByLabel('Search for a place').click()
    await page.getByPlaceholder('Town, address…').fill('Bayonne')

    const list = page.getByTestId('search-suggestions')
    await expect(list.getByRole('button', { name: /Directions to/ }).first()).toBeVisible({
      timeout: 10_000,
    })

    const panel = await page.getByTestId('search-panel').boundingBox()
    expect(panel?.x).toBe(0)
    expect(panel?.y).toBe(0)
    expect(panel?.width).toBe(viewport?.width)
    expect(Math.round(panel?.height ?? 0)).toBe(viewport?.height)

    // The rows run edge to edge and take everything the field leaves
    const box = await list.boundingBox()
    expect(box?.x).toBe(0)
    expect(box?.width).toBe(viewport?.width)
    expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBe(viewport?.height)
  })

  // Chrome with its bar at the bottom announces less room above the keyboard
  // than it shows: whatever lies between the two has to be the search still.
  for (const field of ['map', 'route'] as const) {
    test(`the search is painted behind the keyboard, its last row above it (${field})`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 411, height: 791 })
      await gotoMap(page)
      if (field === 'map') await page.getByLabel('Search for a place').click()
      else {
        await page.goto('/route')
        await page.getByRole('button', { name: 'Destination', exact: true }).click()
      }
      const panel = page.getByTestId('search-panel')
      await panel.getByRole('textbox').fill('Bayonne')
      const rows = panel.getByTestId('place-row')
      await expect(rows).toHaveCount(BAN_FEATURES.length, { timeout: 10_000 })

      await page.evaluate(() => {
        const viewport = window.visualViewport!
        Object.defineProperty(viewport, 'height', { get: () => 435 })
        viewport.dispatchEvent(new Event('resize'))
      })
      const list = page.getByTestId('search-suggestions')
      await expect
        .poll(() => list.evaluate((el) => el.scrollHeight - el.clientHeight))
        .toBeGreaterThan(0)

      expect(
        await page.evaluate(
          () => document.elementFromPoint(200, 460)?.closest('[data-testid="search-panel"]') != null,
        ),
      ).toBe(true)

      await list.evaluate((el) => el.scrollTo({ top: el.scrollHeight }))
      const last = await rows.last().boundingBox()
      expect(last!.y + last!.height).toBeLessThanOrEqual(435)

      // The arrow keys bring a row into the part on screen, not behind the keys
      await list.evaluate((el) => el.scrollTo({ top: 0 }))
      await panel.getByRole('textbox').focus()
      for (let i = 0; i < BAN_FEATURES.length; i++) await page.keyboard.press('ArrowDown')
      await expect(rows.last()).toBeFocused()
      const focused = await rows.last().boundingBox()
      expect(focused!.y + focused!.height).toBeLessThanOrEqual(435)
    })
  }

  test('an unmatched search says so instead of showing a blank screen', async ({ page }) => {
    await page.route(GEOPF_ADDRESS, (route) =>
      route.fulfill({ json: { type: 'FeatureCollection', features: [] } }),
    )
    await gotoMap(page)
    await page.getByLabel('Search for a place').click()

    // Nothing typed, nothing remembered: what the field is for
    await expect(page.getByText('Search a town or an address')).toBeVisible()

    await page.getByPlaceholder('Town, address…').fill('Zzzzzz')
    await expect(page.getByText('No place matches')).toBeVisible({ timeout: 10_000 })
  })
})

// « Directions › » leaves the search on its own history entry rather than
// popping it: the route setup stacks on top, so Back returns to where the
// destination was picked instead of dropping straight onto the map.
test('back out of the route setup returns to the search', async ({ page }) => {
  await gotoMap(page)
  await page.getByLabel('Search for a place').click()
  await page.getByPlaceholder('Town, address…').fill('Bayonne')
  await page
    .getByRole('button', { name: 'Directions to Bayonne' })
    .click({ timeout: 10_000 })
  await expect(page.getByPlaceholder('Town, address…')).toHaveCount(0)

  await page.goBack()
  await expect(page.getByPlaceholder('Town, address…')).toBeVisible()
})

test('the suggestion list ranks localities first', async ({ page }) => {
  await gotoMap(page)
  await page.getByLabel('Search for a place').click()
  await page.getByPlaceholder('Town, address…').fill('Bayonne')

  const list = page.getByTestId('search-suggestions')
  const rows = list.getByRole('button', { name: /Directions to/ })
  await expect(rows.first()).toBeVisible({ timeout: 10_000 })

  // Every suggestion is rendered — more than the previous cap of 5.
  await expect(rows).toHaveCount(BAN_FEATURES.length)

  // The town ranks above the street, which ranks above the house numbers.
  const labels = await rows.evaluateAll((els) =>
    els.map((el) => el.getAttribute('aria-label')?.replace('Directions to ', '') ?? ''),
  )
  expect(labels[0]).toBe('Bayonne')
  expect(labels[1]).toBe('Rue de Bayonne')
  expect(labels[2]).toBe('1 rue de Bayonne')

  // The list scrolls: it keeps every answer, however little room there is.
  expect(await list.evaluate((el) => getComputedStyle(el).overflowY)).toBe('auto')
})

// The BAN only knows addresses: a railway station or an airport comes from
// the IGN's point-of-interest index, merged into the same list.
test('a point of interest ranks between the town and its streets', async ({ page }) => {
  await page.route(GEOPF_POI, (route) =>
    route.fulfill({
      json: {
        type: 'FeatureCollection',
        features: [
          {
            geometry: { coordinates: [-1.4704, 43.4969] },
            properties: {
              toponym: 'Gare de Bayonne',
              category: ['gare voyageurs uniquement', 'transport'],
              postcode: ['64100'],
              city: ['Bayonne'],
              score: 0.9,
            },
          },
        ],
      },
    }),
  )
  await gotoMap(page)
  await page.getByLabel('Search for a place').click()
  await page.getByPlaceholder('Town, address…').fill('Bayonne')

  const list = page.getByTestId('search-suggestions')
  const rows = list.getByRole('button', { name: /Directions to/ })
  await expect(rows).toHaveCount(BAN_FEATURES.length + 1, { timeout: 10_000 })

  const labels = await rows.evaluateAll((els) =>
    els.map((el) => el.getAttribute('aria-label')?.replace('Directions to ', '') ?? ''),
  )
  expect(labels.slice(0, 3)).toEqual(['Bayonne', 'Gare de Bayonne', 'Rue de Bayonne'])
  await expect(list.getByText('64100 Bayonne')).toBeVisible()
})
