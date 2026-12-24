import { test, expect, gotoMap, phoneOnly } from './fixtures'

test('starring a station pins it to Favorites, which opens its page', async ({ page }) => {
  await gotoMap(page)

  // Empty state until something is starred
  await page.getByText('Favorites', { exact: true }).click()
  await expect(page.getByText('No favorites yet')).toBeVisible()

  // Star the shown station from its detail page
  await page.getByText('Map', { exact: true }).click()
  await page.getByText(/Upd\. /).first().click()
  await page.getByRole('button', { name: 'Add to favorites' }).click()
  await expect(page.getByRole('button', { name: 'Remove from favorites' })).toBeVisible()
  await page.getByRole('button', { name: /^(Back|Close the station page)$/ }).click()

  // Listed with a live price and the sort chips (« Best choice » by default)
  await page.getByText('Favorites', { exact: true }).click()
  await expect(
    page.locator('button[aria-label^="Remove "][aria-label$="from favorites"]').first(),
  ).toBeVisible()
  await expect(page.getByText('€').first()).toBeVisible()
  await expect(page.getByText('Best choice', { exact: true })).toBeVisible()

  // A row opens the station's page, over the list or beside it in a window
  await page.getByTestId('favorite-row').first().click()
  await expect(page.getByTestId('lead-fuel')).toBeVisible()
  expect(new URL(page.url()).pathname).toMatch(/^\/station\//)
})

test.describe('a long list on a phone', () => {
  phoneOnly()

  const at = { init: 'ST', lat: 43.6101, lng: 1.4519 }
  const DEMO = ['su', 'in', 'ca', 'mo', 'te', 'bp', 'es', 'le', 'au', 'av', 'ag', 'ir']
  test.use({
    seed: {
      sourceId: 'demo',
      onboarded: true,
      lastPos: { lat: 43.6047, lng: 1.4442 },
      favorites: [...DEMO, 'gone'].map((id) => ({ id, name: `Station ${id}`, ...at })),
    },
  })

  test('comes back where it was once the page is closed', async ({ page }) => {
    // Short enough for the list to scroll. Set here: `phoneOnly` reads the
    // viewport of the project.
    await page.setViewportSize({ width: 390, height: 640 })
    await gotoMap(page)
    await page.getByText('Favorites', { exact: true }).click()
    // The last one is the station nothing can give
    const last = page.getByTestId('favorite-row').nth(-2)
    await last.scrollIntoViewIfNeeded()
    const y = (await last.boundingBox())!.y
    await last.click()
    await expect(page.getByTestId('lead-fuel')).toBeVisible()
    await page.goBack()
    await expect(last).toBeInViewport()
    expect(Math.abs((await last.boundingBox())!.y - y)).toBeLessThan(2)

    // From another screen, the list starts at the top
    await page.getByText('Map', { exact: true }).click()
    await page.getByText('Favorites', { exact: true }).click()
    await expect(page.getByTestId('favorite-row').first()).toBeInViewport()
    await expect(last).not.toBeInViewport()

    // Nor does a page left for the map keep the place
    await last.click()
    await page.getByText('Show on the map ›').click()
    await page.getByText('Favorites', { exact: true }).click()
    await expect(page.getByTestId('favorite-row').first()).toBeInViewport()
  })

  test('a favorite the app cannot read by id goes to its area on the map', async ({ page }) => {
    await gotoMap(page)
    await page.getByText('Favorites', { exact: true }).click()
    await page.getByTitle('Show Station gone on the map').click()
    await expect.poll(() => new URL(page.url()).pathname).toBe('/')
  })
})
