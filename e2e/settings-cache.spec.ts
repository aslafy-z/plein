import { test, expect, gotoMap, openZoneList, unfold, ZONE_HEADING } from './fixtures'

// « Offline data » must be able to answer "what is this app keeping, and how do I
// get rid of it". Instrumentation here has to be data rather than console
// logs — the fixture fails any test whose page logs an error — so the readout
// IS the observability, and it is worth asserting.

test.use({ seed: { sourceId: 'demo', onboarded: true } })

const openSettings = async (page: import('@playwright/test').Page) => {
  await page.getByRole('button', { name: 'Settings' }).click()
  await unfold(page, 'offline')
  await expect(page.getByTestId('cache-stats')).toBeVisible()
}

test('Settings reports the cached zones and clears them', async ({ page }) => {
  await gotoMap(page)
  // The area is written on idle; give the flush its window before reading back
  await page.waitForTimeout(1500)

  await openSettings(page)

  // « 1 area stored · 18 kB · oldest just now »
  await expect(page.getByTestId('cache-stats')).toContainText(/area stored|areas stored/)

  const clear = page.getByRole('button', { name: /Clear offline data/ })
  await expect(clear).toBeEnabled()
  await clear.click()

  await expect(page.getByTestId('cache-stats')).toHaveText('No area stored yet')
  // Nothing left to clear, and the settings themselves survived the wipe
  await expect(clear).toBeDisabled()
  await expect(page.getByTestId('fold-source')).toContainText('Demo data')

  // The map still works: the source is simply queried again. `.first()` —
  // the desktop rail also carries the brand button back to the map.
  await page.getByRole('button', { name: 'Map', exact: true }).click()
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
  await openZoneList(page)
})

test('the counter includes the basemap tiles, and « Clear » sweeps them too', async ({ page }) => {
  await gotoMap(page)
  // Let the area flush land before Settings opens, so nothing rewrites the
  // stations cache behind the clear below (same window as the test above)
  await page.waitForTimeout(1500)

  // The dev server never registers the worker, so Cache Storage starts empty
  // here: seed the tile cache the worker would have filled. The names mirror
  // src/lib/swCaches.ts — the current generation plus an abandoned one, which
  // survives until the next worker activates and must still be counted.
  await page.evaluate(async () => {
    const current = await caches.open('plein-tiles-v6')
    await current.put('https://tiles.openfreemap.org/planet/5/16/11.pbf', new Response('t'))
    await current.put('https://tiles.openfreemap.org/planet/5/17/11.pbf', new Response('t'))
    const stale = await caches.open('plein-tiles-v4')
    await stale.put('https://tiles.versatiles.org/tiles/osm/5/18/11', new Response('t'))
  })

  await openSettings(page)

  // « 3 map tiles · ≈ 117 kB » under the areas line
  await expect(page.getByTestId('cache-stats')).toContainText('3 map tiles')

  const clear = page.getByRole('button', { name: /Clear offline data/ })
  await expect(clear).toBeEnabled()
  await clear.click()

  await expect(page.getByTestId('cache-stats')).not.toContainText('map tile')
  await expect(clear).toBeDisabled()
  // Both generations are gone from Cache Storage itself, not just the readout.
  // In a window the map stays behind Settings, and reading what it still has
  // to fetch opens the current cache again, empty.
  expect(
    await page.evaluate(async () => {
      const names = (await caches.keys()).filter((n) => n.startsWith('plein-tiles-'))
      const held = await Promise.all(names.map(async (n) => (await caches.open(n)).keys()))
      return held.flat().map((r) => r.url)
    }),
  ).toEqual([])
})

test('the map tiles are counted only while the section is open', async ({ page }) => {
  // Only the count of the tiles lists the caches; the map asks for one by name
  await page.addInitScript(() => {
    const counted = window as unknown as { tileCounts: number }
    counted.tileCounts = 0
    const keys = CacheStorage.prototype.keys
    CacheStorage.prototype.keys = function () {
      counted.tileCounts++
      return keys.call(this)
    }
  })
  const counts = () => page.evaluate(() => (window as unknown as { tileCounts: number }).tileCounts)
  await gotoMap(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByTestId('fold-offline')).toHaveAttribute('aria-expanded', 'false')
  await page.waitForTimeout(5000)
  expect(await counts()).toBe(0)

  await unfold(page, 'offline')
  await expect.poll(counts).toBeGreaterThan(0)

  await page.getByTestId('fold-offline').click()
  const folded = await counts()
  await page.waitForTimeout(3000)
  expect(await counts()).toBe(folded)
})
