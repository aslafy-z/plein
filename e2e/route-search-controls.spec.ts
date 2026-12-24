import { test, expect, gotoMap, desktopOnly, phoneOnly, GEOPF_ADDRESS } from './fixtures'

// The route's departure and arrival fields ARE the map's place search
// (PlaceField): same debounce, same spinner, same ✕, same containers. This
// covers the route-specific policy on top of it — « My position » as a value
// the departure carries, and the phone's full-screen search naming the field
// it fills. The shared close/ring/dropdown behaviour is search-close.spec.ts.

// lastFix: the departure only READS « My position » where the app has one —
// a fix the runner's Chromium never grants, so the last known one is seeded.
test.use({
  seed: {
    sourceId: 'fr',
    onboarded: true,
    lastPos: { lat: 43.6047, lng: 1.4442 },
    lastFix: { lat: 43.6047, lng: 1.4442 },
  },
})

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
  // A geocoder that takes its time — long enough for the spinner to be observable
  await page.route(GEOPF_ADDRESS, async (route) => {
    await new Promise((r) => setTimeout(r, 1_500))
    await route
      .fulfill({
        json: {
          type: 'FeatureCollection',
          features: [
            {
              geometry: { coordinates: [-0.5792, 44.8378] },
              properties: { label: 'Bordeaux centre', context: '33, Gironde, Nouvelle-Aquitaine' },
            },
          ],
        },
      })
      .catch(() => {})
  })
})

// Both arrangements, one rule — the endpoint triggers are what differs (a
// button on a phone, an input on a window), so the two halves are measured
// through their slots rather than through a role.
test('the two endpoints split one line, departure left, destination right', async ({ page }) => {
  test.skip((page.viewportSize()?.width ?? 0) >= 960, 'a window stacks them in its panel')
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()

  const departure = await page.getByTestId('route-endpoint-from').boundingBox()
  const destination = await page.getByTestId('route-endpoint-to').boundingBox()
  if (!departure || !destination) throw new Error('the endpoint fields are not measurable')

  // ONE line, not a stack: same top edge, departure entirely left of the
  // destination — the vertical space over the corridor belongs to the map
  expect(Math.abs(departure.y - destination.y)).toBeLessThanOrEqual(1)
  expect(departure.x + departure.width).toBeLessThanOrEqual(destination.x)
  // Halves of that line: neither endpoint may take the other's width
  expect(Math.abs(departure.width - destination.width)).toBeLessThanOrEqual(1)
})

test.describe('window', () => {
  desktopOnly('the inline fields with an attached dropdown are the desktop arrangement')

  test('the panel holds the two fields and the options, no more', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()
    const box = async (id: string) => (await page.getByTestId(id).boundingBox())!
    const panel = await box('route-panel')
    const from = await box('route-endpoint-from')
    const to = await box('route-endpoint-to')
    // One under the other, in the panel
    // As far from its edge on the top as on the sides
    expect(from.x - panel.x).toBeCloseTo(16, 0)
    expect(from.y - panel.y).toBeCloseTo(16, 0)
    expect(panel.x + panel.width - from.x - from.width).toBeCloseTo(16, 0)
    expect(to.x).toBe(from.x)
    expect(to.y - (from.y + from.height)).toBeCloseTo(8, 0)
    // The car and the hour on one line, the roads to avoid on the next, and
    // the glass stops under them
    const middles = (id: string) =>
      page.getByTestId(id).locator('button, input').evaluateAll((els) => els.map((e) => {
        const b = e.getBoundingClientRect()
        return Math.round((b.top + b.bottom) / 2)
      }))
    const car = await middles('route-pref-chips')
    expect(car).toHaveLength(3)
    expect(new Set(car).size).toBe(1)
    const roads = await middles('route-avoid-chips')
    expect(roads).toHaveLength(2)
    expect(new Set(roads).size).toBe(1)
    expect(panel.height).toBeLessThan(230)

    // The tank is one click behind its level
    const tank = page.getByRole('button', { name: 'Tank 70 %' })
    const slider = page.getByRole('slider', { name: 'Tank at departure' })
    await expect(slider).toHaveCount(0)
    await tank.click()
    await expect(slider).toBeVisible()
    await tank.click()
    await expect(slider).toHaveCount(0)
  })

  test('the route fields show the search in progress and clear themselves', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()

    const spinner = page.getByRole('status', { name: 'Searching…' })
    const departure = page.getByPlaceholder('From')
    const destination = page.getByRole('textbox', { name: 'Destination' })
    const clearDestination = page.getByRole('button', { name: 'Clear the destination' })

    await expect(spinner).toBeHidden()
    await expect(clearDestination).toBeHidden()
    // « My position » is a value the departure field carries
    await expect(departure).toHaveValue('My position')

    // ── Destination: spinner while the geocoder answers, then the ✕ ──
    await destination.fill('Bordeaux')
    await expect(spinner).toBeVisible()
    await expect(clearDestination).toBeVisible()

    await expect(page.getByText('Bordeaux centre')).toBeVisible({ timeout: 10_000 })
    await expect(spinner).toBeHidden()

    await clearDestination.click()
    await expect(destination).toHaveValue('')
    // Clearing drops the pending search with the suggestions
    await expect(page.getByText('Bordeaux centre')).toBeHidden()

    // ── Departure: it edits as EMPTY (« My position » is not text to fix),
    // and an empty field means « wherever I am » again once it settles ──
    await departure.click()
    await expect(departure).toHaveValue('')
    await departure.fill('Bordeaux')
    const clearDeparture = page.getByRole('button', { name: 'Clear the departure' })
    await expect(clearDeparture).toBeVisible()
    await clearDeparture.click()
    await expect(departure).toHaveValue('')

    await destination.click()
    await expect(departure).toHaveValue('My position')
  })
})

test.describe('phone', () => {
  phoneOnly('the full-screen search opening from the field is the phone arrangement')

  test('a field opens the shared full-screen search, named after the field', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()

    // The two triggers float over the map
    await expect(page.getByRole('button', { name: /^Departure(: |$)/ })).toContainText(
      'My position',
    )
    await page.getByRole('button', { name: /^Destination(: |$)/ }).click()

    // The same portalled panel as the map's search — with the field's name
    const panel = page.getByTestId('search-panel')
    await expect(panel).toBeVisible()
    await expect(panel.getByText('Destination', { exact: true })).toBeVisible()

    const input = page.getByPlaceholder('Destination')
    await expect(input).toBeFocused()
    await input.fill('Bordeaux')
    await expect(page.getByRole('status', { name: 'Searching…' })).toBeVisible()
    await expect(page.getByText('Bordeaux centre')).toBeVisible({ timeout: 10_000 })

    // The system Back closes the search onto the route stage, not the app
    await page.goBack()
    await expect(panel).toHaveCount(0)
    // Without a pick, the field is as it was
    await expect(page.getByRole('button', { name: 'Where to?' })).toBeVisible()
  })

  test('the trip options are in the head of the sheet, at hand before any pick', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()

    // Picking a destination computes right away, so the toggles must be
    // reachable BEFORE the pick, with the sheet folded
    const chips = page.getByTestId('route-pref-chips')
    const tolls = chips.getByRole('button', { name: 'No tolls' })
    const motorways = chips.getByRole('button', { name: 'No motorways' })
    const tank = chips.getByRole('button', { name: 'Tank 70 %' })
    const boxes = []
    for (const chip of [tank, motorways, tolls]) {
      const box = (await chip.boundingBox())!
      expect(Math.round(box.height)).toBeGreaterThanOrEqual(44)
      boxes.push(box)
    }
    expect(new Set(boxes.map((b) => Math.round(b.y))).size, 'one line').toBe(1)

    // The toggle state lives in aria-pressed (and the fill) — the label
    // itself never changes, so the chip keeps its width
    await tolls.click()
    await expect(tolls).toHaveAttribute('aria-pressed', 'true')
    await tolls.click()
    await expect(tolls).toHaveAttribute('aria-pressed', 'false')

    // The tank chip names the value (70 % is the default departure tank) and
    // opens the sheet on the slider, which then stands for it
    await tank.click()
    await expect(
      page.getByRole('button', { name: /the route details/ }),
    ).toHaveAttribute('aria-expanded', 'true')
    await expect(page.getByRole('slider', { name: 'Tank at departure' })).toBeInViewport()
    await expect(tank).toHaveCount(0)
    await expect(page.getByText('Diesel', { exact: true })).toHaveCount(1)
    await expect(page.getByRole('button', { name: 'No tolls' })).toHaveCount(1)
  })

  test('the main button asks for the destination', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()
    await page.getByRole('button', { name: 'Where to?' }).click()
    await expect(page.getByTestId('search-panel')).toBeVisible()
    await expect(page.getByPlaceholder('Destination')).toBeFocused()
  })

  test('picking a place fills the field it was opened for', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Route', { exact: true }).click()

    await page.getByRole('button', { name: /^Destination(: |$)/ }).click()
    await page.getByPlaceholder('Destination').fill('Bordeaux')
    await page
      .getByTestId('search-suggestions')
      .getByText('Bordeaux centre')
      .click({ timeout: 10_000 })

    await expect(page.getByTestId('search-panel')).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Destination: Bordeaux centre', exact: true })).toBeVisible()
    // The departure was untouched
    await expect(page.getByRole('button', { name: 'Departure: My position', exact: true })).toBeVisible()
  })
})
