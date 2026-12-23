import { fuelChip, test, expect, gotoMap, mapZoom, desktopOnly, DESKTOP_MIN_WIDTH, ZONE_HEADING, filtersChip } from './fixtures'

// The desktop arrangement (src/lib/layout.ts). Above DESKTOP_MIN_WIDTH the app
// fills the window instead of being letterboxed into a phone-shaped column:
// navigation moves to a side rail, the map runs edge to edge with the zone
// list floating over its left edge, and the filters become an anchored
// popover. This file covers that wiring — the gestures it replaces stay in
// map.spec.ts, scoped to the phone project.

desktopOnly()

test.beforeEach(async ({ page }) => {
  await gotoMap(page)
})

test('the app fills the window instead of a phone-shaped column', async ({ page, viewport }) => {
  const shell = await page.locator('.app-shell').boundingBox()
  if (!shell) throw new Error('app shell not found')
  // The old layout pinned a 428px frame to the middle of the window
  expect(shell.width).toBe(viewport!.width)
  expect(shell.width).toBeGreaterThanOrEqual(DESKTOP_MIN_WIDTH)
  // …and the page itself never scrolls sideways
  const overflows = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  )
  expect(overflows, 'the window must not scroll horizontally').toBe(false)
})

test('navigation is a side rail, not a bottom tab bar', async ({ page }) => {
  // The rail carries the wordmark, which doubles as the way back to the map
  const home = page.getByRole('button', { name: /^Plein\./ })
  await expect(home).toBeVisible()

  const rail = await home.boundingBox()
  const shell = await page.locator('.app-shell').boundingBox()
  if (!rail || !shell) throw new Error('layout not measurable')
  // Top-left, where a desktop user looks for it — not on the bottom edge
  expect(rail.y).toBeLessThan(shell.height / 3)

  for (const tab of ['Map', 'Route', 'Favorites', 'Settings']) {
    await expect(page.getByRole('button', { name: tab, exact: true })).toBeVisible()
  }
  await expect(page.getByRole('button', { name: 'Map', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )

  // Nothing to pull up: the sheet and its handle only exist on a phone
  await expect(page.getByRole('button', { name: /list of stations/ })).toHaveCount(0)

  // The wordmark navigates home
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByText('Default fuel')).toBeVisible()
  await home.click()
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
})

test('the zone list floats over the map, and a row selects on it', async ({ page }) => {
  // Floating means already there — no gesture, no tap
  const list = page.getByTestId('zone-list')
  await expect(list).toBeVisible()
  await expect(page.getByText('Station U · Croix-Blanche').first()).toBeVisible()

  const listBox = await list.boundingBox()
  const map = await page.locator('.leaflet-container').first().boundingBox()
  if (!listBox || !map) throw new Error('layout not measurable')
  // Over, not beside: the map runs edge to edge under the panel — it starts
  // left of the list and continues past its right edge
  expect(listBox.x).toBeGreaterThan(map.x)
  expect(map.x + map.width).toBeGreaterThan(listBox.x + listBox.width)

  // One click on a row: its page opens beside the list, which stays put,
  // and closing it hands the zone card back
  await page.locator('button[aria-label^="Open the "][aria-label$=" sheet"]').nth(1).click()
  await expect(page.getByText('Services')).toBeVisible()
  await expect(list).toBeVisible()
  // The rail still says where the reader is
  await expect(page.getByRole('button', { name: 'Map', exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  )

  // The cross closes the row of buttons, on the right as on the filters
  const cross = page.getByRole('button', { name: 'Close the station page' })
  const crossBox = await cross.boundingBox()
  const shareBox = await page.getByRole('button', { name: 'Share the station', exact: true }).boundingBox()
  if (!crossBox || !shareBox) throw new Error('layout not measurable')
  expect(crossBox.x).toBeGreaterThan(shareBox.x)
  await cross.click()
  await expect(page.getByText(/The best choice/).first()).toBeVisible()
})

test('the filters are a popover: Escape and a click outside both close it', async ({ page }) => {
  const dialog = page.getByRole('dialog')

  await filtersChip(page).click()
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Search radius')).toBeVisible()
  // The service chips are the same in both arrangements, AdBlue included —
  // the popover is a frame around the shared body, never a second copy of it
  const adBlue = dialog.getByRole('button', { name: 'AdBlue', exact: true })
  await expect(adBlue).toHaveAttribute('aria-pressed', 'false')
  await adBlue.click()
  await expect(adBlue).toHaveAttribute('aria-pressed', 'true')
  await expect(
    dialog.getByText(/French and Portuguese stations stay listed/),
  ).toBeVisible()
  await adBlue.click()

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  // …and a click outside, the other thing a window offers that a sheet doesn't
  await filtersChip(page).click()
  await expect(dialog).toBeVisible()
  await page.getByRole('button', { name: 'Close the filters' }).click({ position: { x: 20, y: 20 } })
  await expect(dialog).toHaveCount(0)
  await expect(page.getByText(ZONE_HEADING)).toBeVisible()
})

test('a station page leaves the list and the menu in sight', async ({ page }) => {
  await page.getByText(/Upd\. /).first().click()

  await expect(page.getByText('12 route de la Croix-Blanche · 31000 Toulouse')).toBeVisible()
  // No mini-map here: the live map right of the panel already shows the pin
  await expect(page.locator('[aria-label="Map of the station"]')).toHaveCount(0)
  // Still oriented: the list stays up above the fiche, the navigation did
  // not disappear under a full-screen page, the live map is still there
  await expect(page.getByTestId('zone-list')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Settings', exact: true })).toBeVisible()
  await expect(page.locator('.leaflet-container').first()).toBeVisible()

  // A narrow document stays narrow — it must not stretch across the region
  const card = await page.getByText('12 route de la Croix-Blanche · 31000 Toulouse').boundingBox()
  const shell = await page.locator('.app-shell').boundingBox()
  if (!card || !shell) throw new Error('layout not measurable')
  expect(card.width).toBeLessThan(shell.width * 0.6)

  // « Go there » wiring: the demo station's point is the source's own (no OSM
  // forecourt behind it), so Google gets a brand + address search, the safe
  // choice for a point that may be off. The point-vs-search rule itself is
  // unit-tested in src/lib/mapsHandoff.test.ts.
  await page.evaluate(() => {
    const w = window as unknown as { __opened: string[] }
    w.__opened = []
    window.open = (url?: string | URL) => {
      w.__opened.push(String(url))
      return null
    }
  })
  await page.getByRole('button', { name: /^Go there/ }).click()
  const opened = await page.evaluate(() => (window as unknown as { __opened: string[] }).__opened)
  expect(opened).toEqual([
    'https://www.google.com/maps/dir/?api=1&destination=' +
      encodeURIComponent('Système U 12 route de la Croix-Blanche 31000 Toulouse') +
      '&travelmode=driving',
  ])

  await page.getByRole('button', { name: 'Close the station page' }).click()
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
})

test('comparing stations leaves one fiche to close, not a pile', async ({ page }) => {
  const rows = page.locator('button[aria-label^="Open the "][aria-label$=" sheet"]')
  const depth = await page.evaluate(() => history.length)

  await rows.nth(0).click()
  await expect(page.getByText('Services')).toBeVisible()
  const first = new URL(page.url()).pathname

  // Reading the next station is a swap: the panel changes fiche in place, so
  // it must swap the history entry rather than stack one per station read.
  await rows.nth(1).click()
  await expect(page).not.toHaveURL(new RegExp(`${first}$`))
  await rows.nth(2).click()
  await expect(page.getByText('Services')).toBeVisible()
  expect(await page.evaluate(() => history.length)).toBe(depth + 1)

  // One ✕ — not one per station compared
  await page.getByRole('button', { name: 'Close the station page' }).click()
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
  expect(new URL(page.url()).pathname).toBe('/')
})

test('browser back leaves the fiche instead of replaying the stations read', async ({ page }) => {
  const rows = page.locator('button[aria-label^="Open the "][aria-label$=" sheet"]')

  await rows.nth(0).click()
  await expect(page.getByText('Services')).toBeVisible()
  const first = new URL(page.url()).pathname
  await rows.nth(1).click()
  await expect(page).not.toHaveURL(new RegExp(`${first}$`))

  await page.goBack()
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
  expect(new URL(page.url()).pathname).toBe('/')
})

test('an empty zone hugs the panel instead of filling it with void', async ({ page }) => {
  const stage = await page.locator('.leaflet-container').first().boundingBox()
  if (!stage) throw new Error('layout not measurable')

  // The zone's live region stands, empty, under the card — mark the node so
  // the empty state can be shown to land in IT rather than in a fresh one
  const zoneStatus = page.getByTestId('zone-panel').getByRole('status')
  await expect(zoneStatus).toBeEmpty()
  await zoneStatus.evaluate((el) => el.setAttribute('data-standing-region', ''))

  // Carrefour's only station in the demo zone is not open 24/7, so the two
  // filters together leave nothing — no card, and therefore no list
  await filtersChip(page).click()
  await page.getByRole('button', { name: /^Brands/ }).click()
  await page.getByRole('button', { name: 'Carrefour 1' }).click()
  await page.getByRole('button', { name: 'Open 24/7', exact: true }).click()
  await page.getByText('Show 0 stations', { exact: true }).click()

  // The empty state names the miss, what caused it, and the way out
  await expect(page.getByText('No station matches your filters.')).toBeVisible()
  await expect(page.locator('[data-standing-region]')).toContainText(
    'No station matches your filters.',
  )
  await expect(page.getByText('Active filters:')).toBeVisible()
  await expect(page.getByText('Carrefour', { exact: true })).toBeVisible()
  await expect(page.getByText('Open 24/7', { exact: true })).toBeVisible()

  // …and the panel is that block, not a full-height pane of glass around it:
  // the map keeps most of its left edge
  const panel = await page.getByTestId('zone-panel').boundingBox()
  if (!panel) throw new Error('the panel must still be on screen')
  expect(panel.height).toBeLessThan(stage.height / 2)

  // The button is a real one and leads back to the filters
  await page.getByRole('button', { name: 'Adjust filters' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
})

test('the map has zoom buttons, which a mouse has no other way to reach', async ({ page }) => {
  const start = await mapZoom(page)

  await page.getByRole('button', { name: 'Zoom in', exact: true }).click()
  await expect(async () => expect(await mapZoom(page)).toBe(start + 1)).toPass()

  await page.getByRole('button', { name: 'Zoom out', exact: true }).click()
  await expect(async () => expect(await mapZoom(page)).toBe(start)).toPass()
})

test('Escape closes the station page, "/" goes to the search', async ({ page }) => {
  const address = page.getByText('12 route de la Croix-Blanche · 31000 Toulouse')
  await page.getByText(/Upd\. /).first().click()
  await expect(address).toBeVisible()

  // The search opened over the page takes the first Escape
  await page.keyboard.press('/')
  const field = page.locator('.search-box input')
  await expect(field).toBeFocused()
  await page.keyboard.type('a/b')
  await expect(field).toHaveValue('a/b')
  await page.keyboard.press('Escape')
  await expect(field).toHaveCount(0)
  await expect(address).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(address).toHaveCount(0)
  await expect(page).toHaveURL(/\/(\?.*)?$/)
})

test('"/" goes to the destination on the trip form', async ({ page }) => {
  await page.getByRole('button', { name: 'Route', exact: true }).click()
  const to = page.getByTestId('route-endpoint-to').locator('input')
  await expect(to).toBeVisible()
  await page.keyboard.press('/')
  await expect(to).toBeFocused()
  await expect(to).toHaveValue('')
})

test('Settings leaves the logo to the side menu', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(page.getByText('Appearance', { exact: true })).toBeVisible()
  await expect(page.getByText(/^Plein\.?$/)).toHaveCount(1)
})

test.describe('the search over the list', () => {
  const place = (label: string, at: number) => ({ label, sublabel: 'Tarn', point: { lat: 43.93, lng: 2.15 }, kind: 'locality', at })
  test.use({
    seed: { sourceId: 'demo', onboarded: true, searchHistory: ['Albi', 'Gaillac', 'Castres', 'Mazamet'].map(place) },
  })

  test('covers it, and a click on the map closes it', async ({ page }) => {
    const panel = (await page.getByTestId('zone-panel').boundingBox())!
    expect(panel.width).toBe(page.viewportSize()!.width >= 1280 ? 400 : 360)

    // The card enters with an animation, which holds what is inside it down
    const favorite = page.getByRole('button', { name: /^Add .* to favorites$/ }).first()
    await favorite.evaluate((el) => Promise.all(el.closest('.sheet-swap')!.getAnimations().map((a) => a.finished)))
    const star = (await favorite.boundingBox())!

    await page.keyboard.press('/')
    const list = page.getByTestId('search-suggestions')
    await expect(list.getByTestId('place-row')).toHaveCount(4)
    // Nothing of the card under it shows through
    const covered = await page.evaluate(
      ([x, y]) => document.elementFromPoint(x, y)?.closest('[data-testid=search-suggestions]') != null,
      [star.x + star.width / 2, star.y + star.height / 2],
    )
    expect(covered).toBe(true)

    await page.mouse.click(panel.x + panel.width + 200, 300)
    await expect(page.locator('.search-box input')).toHaveCount(0)
  })
})

test('Settings take the panel over the map, and close on the screen they came from', async ({ page }) => {
  await page.getByRole('button', { name: 'Favorites', exact: true }).click()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  const panel = page.getByTestId('zone-panel')
  await expect(panel.getByRole('heading', { name: 'Settings' })).toBeVisible()
  await expect(page.locator('.leaflet-container')).toBeVisible()
  await page.getByRole('button', { name: 'Close the settings' }).click()
  await expect(page.getByText('No favorites yet')).toBeVisible()

  // From a station page: Escape goes back to it, and it still closes on the map
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await page.getByTestId('zone-row').first().click()
  const close = page.getByRole('button', { name: 'Close the station page' })
  await expect(close).toBeVisible()
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await expect(close).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(close).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByTestId('zone-row').first()).toBeVisible()
  await expect(close).toHaveCount(0)
})

test('a pin clicked from Settings opens its station', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.locator('.leaflet-marker-icon[aria-label^="Station U · Croix-Blanche, "]').getByText('1.67').click()
  await page.getByRole('button', { name: 'Close the station page' }).click()
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible()
})

test('a fuel changed in Settings stays once they are closed, and Settings opened by their address close on the map', async ({ page }) => {
  await page.getByRole('button', { name: 'Settings', exact: true }).click()
  await page.getByRole('button', { name: 'E85', exact: true }).click()
  await page.getByRole('button', { name: 'Close the settings' }).click()
  await expect(fuelChip(page, 'E85')).toBeVisible()
  await expect.poll(() => new URL(page.url()).searchParams.get('f')).toBe('e85')

  await page.goto('/settings')
  await page.getByRole('button', { name: 'Close the settings' }).click()
  await expect(page.getByTestId('zone-row').first()).toBeVisible({ timeout: 15_000 })
})

test.describe('the station page and the list', () => {
  const box = async (l: import('@playwright/test').Locator) => (await l.boundingBox())!

  test('stand side by side, and another station changes the page in place', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 620 })
    const list = page.getByTestId('zone-list')
    const rows = page.getByTestId('zone-row')
    await expect(rows.first()).toBeVisible()
    await page.waitForTimeout(800)
    const zoom = await mapZoom(page)
    await rows.first().click()
    const beside = page.getByTestId('station-beside')
    await expect(beside).toBeVisible()
    const panel = await box(page.getByTestId('zone-panel'))
    expect(panel.width).toBe(772)
    const l = await box(list)
    const b = await box(beside)
    expect(b.x).toBeGreaterThanOrEqual(l.x + l.width - 1)
    expect(b.y).toBeLessThan(l.y)

    // Both scroll apart: picking a row in sight leaves the list where it is
    const top = () => list.evaluate((el) => el.scrollTop)
    await list.evaluate((el) => el.scrollTo(0, 40))
    const before = await top()
    await rows.filter({ hasText: 'Carrefour Market' }).click()
    await expect(beside.getByText('Carrefour Market', { exact: true })).toBeVisible()

    // The map brings the station out from under the wider panel
    const pin = page.locator('.leaflet-marker-icon[aria-label^="Carrefour Market, "] .pin-bubble')
    const middle = async () => {
      // No box while the pin is redrawn as the selected one
      const p = await pin.boundingBox()
      return p ? p.x + p.width / 2 : -1
    }
    const visible = (panel.x + panel.width + 1280) / 2
    await expect.poll(async () => Math.abs((await middle()) - visible)).toBeLessThan(30)
    expect(await top()).toBe(before)
    // It pans, at the zoom the reader had
    expect(await mapZoom(page)).toBe(zoom)
  })

  test('stand one over the other in a narrower window', async ({ page }) => {
    await page.setViewportSize({ width: 1279, height: 800 })
    await page.getByTestId('zone-row').first().click()
    const cta = page.getByRole('button', { name: /^Go there/ })
    await expect(cta).toBeVisible()
    await expect(page.getByTestId('station-beside')).toHaveCount(0)
    expect((await box(page.getByTestId('zone-panel'))).width).toBe(360)
    const l = await box(page.getByTestId('zone-list'))
    expect((await box(page.getByRole('button', { name: 'Close the station page' }))).y).toBeGreaterThan(l.y + l.height - 1)
  })
})

test('the arrows move the map after a click, and leave a keyboard reader in the list', async ({ page }) => {
  const map = page.locator('.leaflet-container').first()
  const sort = page.getByRole('button', { name: 'Price', exact: true })
  await sort.click()
  await page.keyboard.press('ArrowDown')
  await expect(map).toBeFocused()

  await sort.click()
  // Tab goes by « Distance » and the scrolling list itself, a stop in Chromium
  const row = page.getByTestId('zone-row').first()
  const onRow = () => row.evaluate((el) => el === document.activeElement)
  for (let i = 0; i < 4 && !(await onRow()); i++) await page.keyboard.press('Tab')
  await expect(row).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(row).toBeFocused()
})
