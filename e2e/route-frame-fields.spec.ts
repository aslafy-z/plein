import { test, expect } from './fixtures'

// A computed route is fitted right up to its bounds, and the endpoint fields
// float over the map's top edge: on a trip running north–south, the end at the
// top of the map used to be framed BEHIND them. The fit now treats the fields
// like the panel and the sheet — as a cover — so the trip sits centred in what
// is left between the fields and the bottom of the visible map. In a window the
// fields are in the panel, and the whole height is the trip's.

type Page = import('@playwright/test').Page

/** The endpoint markers (see endpointHtml) */
const departurePin = (page: Page) =>
  page.locator('[data-trip-end="from"]')
const arrivalPin = (page: Page) => page.locator('[data-trip-end="to"]')

async function centerY(pin: ReturnType<typeof departurePin>) {
  const box = await pin.boundingBox()
  expect(box).not.toBeNull()
  return box!.y + box!.height / 2
}

/** Top and bottom of the map the user can actually see */
async function visibleSpan(page: Page) {
  const fields = await page.getByTestId('route-endpoint-from').boundingBox()
  const stage = await page.locator('.leaflet-container').boundingBox()
  expect(fields).not.toBeNull()
  expect(stage).not.toBeNull()
  // A phone's collapsed sheet covers the bottom edge; its handle is its top
  const handle = page.getByRole('button', { name: /the route details/ })
  const sheetTop = (await handle.count()) ? (await handle.boundingBox())!.y : null
  const inPanel = (await page.getByTestId('route-panel').count()) > 0
  return { top: inPanel ? stage!.y : fields!.y + fields!.height, bottom: sheetTop ?? stage!.y + stage!.height }
}

// Due north of Toulouse, ~145 km: the trip is a vertical line, so the fit is
// bound by the stage's height alone.
const NORTH = '44.9,1.4442'
const SOUTH = '43.6047,1.4442'

for (const [name, from, to] of [
  ['southbound', NORTH, SOUTH],
  ['northbound', SOUTH, NORTH],
] as const) {
  test(`a ${name} trip is framed between the endpoint fields and the bottom of the map`, async ({
    page,
  }) => {
    await page.goto(`/route/results?a=${from}&al=A&d=${to}&dl=B`)
    await expect(page.locator('.route-line')).toHaveCount(1)
    await expect(departurePin(page)).toHaveCount(1)
    await expect(arrivalPin(page)).toHaveCount(1)
    // The final layout: the corridor's « Start the trip » CTA grows the
    // phone's collapsed sheet AFTER the geometry was fitted, and the trip has
    // to be re-framed above it (on a slow runner the two land apart)
    await expect(page.getByTestId('route-start-trip')).toBeVisible()
    await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/)

    // Retried as a whole: the layer is redrawn when the corridor's stations
    // land, and a pin measured mid-redraw has no box
    await expect(async () => {
      const ys = [await centerY(departurePin(page)), await centerY(arrivalPin(page))]
      const span = await visibleSpan(page)
      const above = Math.min(...ys) - span.top
      const below = span.bottom - Math.max(...ys)

      // Clear of the fields, and as much room above the trip as under it —
      // fitted against the stage's top edge instead, the trip sits half a
      // fields row too high
      expect(above).toBeGreaterThan(0)
      expect(Math.abs(above - below)).toBeLessThanOrEqual(6)
    }).toPass({ timeout: 5000 })
  })
}

// South-east is where the buttons of the map are.
test('the end of a trip to the south-east stays clear of the map buttons', async ({ page }) => {
  const inWindow = (page.viewportSize()?.width ?? 0) >= 960
  if (inWindow) await page.setViewportSize({ width: 1366, height: 768 })
  // Two trips from Bordeaux that fill the map of their layout into that corner
  const to = inWindow ? '43.6047,1.4442' : '44,0.4'
  await page.goto(`/route/results?a=44.8378,-0.5792&al=A&d=${to}&dl=B`)
  // The final framing, as above: an earlier one may be clear by chance
  await expect(page.getByTestId('route-start-trip')).toBeVisible()
  await expect(page.locator('.leaflet-map-pane')).not.toHaveClass(/leaflet-zoom-anim/)

  await expect(async () => {
    const pin = await arrivalPin(page).boundingBox()
    expect(pin).not.toBeNull()
    const names = ['Recentre on my position', ...(inWindow ? ['Zoom in', 'Zoom out'] : [])]
    for (const name of names) {
      const button = (await page.getByRole('button', { name }).boundingBox())!
      const apart =
        pin!.x + pin!.width <= button.x ||
        pin!.y + pin!.height <= button.y ||
        pin!.y >= button.y + button.height
      expect(apart, `the arrival is under « ${name} »`).toBe(true)
    }
  }).toPass({ timeout: 5000 })
})
