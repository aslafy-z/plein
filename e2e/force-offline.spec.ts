import { test, expect, gotoMap, unfold } from './fixtures'

// The « Force offline mode » switch (Settings › Offline data) must stop every
// station fetch while it holds — the connection here stays perfectly healthy,
// which is exactly what tells forced offline apart from real offline: the
// mock would answer, and the request counter proves it was never asked.
// A standing banner owns up from the moment the switch flips (without the
// futile retry the failure banners carry), and releasing the switch
// revalidates on its own, like connectivity returning.

// lastFix: the recentre control is this spec's exact way back to the loaded
// area, and it only moves the zone for a user geolocation has actually placed
// — without a fix the tap is nothing but a fresh ask.
test.use({
  seed: { sourceId: 'fr', onboarded: true, lastFix: { lat: 43.6047, lng: 1.4442 } },
})

const FORCED = 'Offline mode forced: the prices shown may be out of date.'

// Deterministic gouv flux: echo one station near the queried center.
function fulfillStations(route: import('@playwright/test').Route) {
  const where = new URL(route.request().url()).searchParams.get('where') ?? ''
  const m = /POINT\(([-\d.]+) ([-\d.]+)\)/.exec(where)
  const lng = m ? parseFloat(m[1]) : 1.44
  const lat = m ? parseFloat(m[2]) : 43.6
  return route.fulfill({
    json: {
      total_count: 1,
      results: [
        {
          id: 'e2e-1',
          ville: 'Testville',
          adresse: '1 rue du Test',
          geom: { lat: lat + 0.01, lon: lng },
          gazole_prix: '1.80',
        },
      ],
    },
  })
}

/** Drag the map by (dx, dy) css pixels, starting clear of the desktop panel */
async function drag(page: import('@playwright/test').Page, dx: number, dy: number) {
  const box = await page.locator('.leaflet-container').first().boundingBox()
  if (!box) throw new Error('map container not found')
  const sx = box.x + box.width * (dx > 0 ? 0.7 : 0.35)
  const sy = box.y + box.height * (dy > 0 ? 0.55 : 0.35)
  await page.mouse.move(sx, sy)
  await page.mouse.down()
  await page.mouse.move(sx - dx, sy - dy, { steps: 8 })
  await page.mouse.up()
}

test.beforeEach(async ({ page }) => {
  await page.route('**/brands-fr.json', (route) =>
    route.fulfill({ json: { v: 1, labels: [], pois: [] } }),
  )
})

test('the switch stops station fetches, and releasing it revalidates alone', async ({ page }) => {
  let requests = 0
  await page.route('**/proxy/fr/**', (route) => {
    requests++
    return fulfillStations(route)
  })
  await gotoMap(page)
  const loaded = requests
  expect(loaded).toBeGreaterThan(0)

  // Flip the switch: the standing banner appears at once, before any attempt
  await page.getByRole('button', { name: 'Settings' }).click()
  await unfold(page, 'offline')
  const toggle = page.getByTestId('force-offline-toggle')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await expect(page.getByText(FORCED)).toBeVisible()

  // Drag beyond the fetched 25 km area: the attempt is skipped as offline,
  // so the failure state lands without the request counter ever moving
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  const failedZone = page.getByText('Offline: no stations stored for this area.')
  for (let i = 0; i < 12 && !(await failedZone.isVisible()); i++) {
    await drag(page, 240, 140)
    await page.waitForTimeout(500)
  }
  await expect(failedZone).toBeVisible()
  expect(requests).toBe(loaded)

  // The banner names the mode and drops its retry — an attempt cannot
  // succeed while the switch holds, the way out is the Settings switch
  const banner = page.getByTestId('fallback-banner')
  await expect(banner).toHaveText(FORCED)
  await expect(banner.getByRole('button')).toHaveCount(0)

  // Release the switch: the store revalidates on its own — no reload, no
  // retry tap — and the zone recovers through the live source
  await page.getByRole('button', { name: 'Settings' }).click()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await expect(page.getByText(FORCED)).toHaveCount(0)
  await expect.poll(() => requests, { timeout: 15_000 }).toBeGreaterThan(loaded)
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  // Recentre rather than assert wherever the drags left the map: the zone is
  // 5 km wide and the mock answers around the center it was queried with, so
  // a pan still settling would put the answer outside the zone it belongs to.
  await page.getByRole('button', { name: 'Recentre on my position' }).click()
  await expect(page.getByText(/Testville/).first()).toBeVisible({ timeout: 15_000 })
})

test('the switch stops basemap tiles, which no store gate can reach', async ({ page }) => {
  // The suite runs without WebGL (playwright.config.ts), so this is the
  // raster fallback's <img> tiles — they pass through no provider, so the
  // mode has to be enforced where the URL is handed out (lib/tileGate.ts).
  // The vector map's own gate is covered in tiles.spec.ts. Every tile host
  // is counted: OpenFreeMap (tiles and glyph ranges), OSM, and the dev-server
  // proxy the fallback layer uses.
  let tiles = 0
  page.on('request', (req) => {
    if (/tiles\.openfreemap\.org\/(planet\/[^/?]+\/|fonts\/)|tile\.openstreetmap\.org|\/tiles\//.test(req.url())) tiles++
  })
  await page.route('**/proxy/fr/**', fulfillStations)
  await gotoMap(page)
  await expect.poll(() => tiles, { timeout: 15_000 }).toBeGreaterThan(0)

  await page.getByRole('button', { name: 'Settings' }).click()
  await unfold(page, 'offline')
  const toggle = page.getByTestId('force-offline-toggle')
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'true')
  await page.getByRole('button', { name: 'Map', exact: true }).click()

  // Pan across several screens of fresh, never-fetched map: every tile the
  // gate declines paints blank instead of reaching the network.
  const gated = tiles
  for (let i = 0; i < 4; i++) {
    await drag(page, 300, 200)
    await page.waitForTimeout(400)
  }
  await page.waitForTimeout(1000)
  expect(tiles).toBe(gated)

  // Released: the blanked tiles are fetched for real, without a reload
  await page.getByRole('button', { name: 'Settings' }).click()
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-checked', 'false')
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await expect.poll(() => tiles, { timeout: 15_000 }).toBeGreaterThan(gated)
})
