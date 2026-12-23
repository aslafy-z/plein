import { test, expect, gotoMap, pickRoutePlace } from './fixtures'

// What each end becomes is src/lib/reverseTrip.test.ts; here, that the button
// exchanges what the fields show and computes the way back.
test.use({
  seed: { sourceId: 'demo', onboarded: true, lastFix: { lat: 43.6047, lng: 1.4442 } },
})

test('one button computes the way back', async ({ page }) => {
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  const reverse = page.getByRole('button', { name: 'Reverse the trip' })
  await expect(reverse).toHaveCount(0)

  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page).toHaveURL(/[?&]d=44/)
  const from = page.getByTestId('route-endpoint-from')
  const to = page.getByTestId('route-endpoint-to')
  const shows = async (end: typeof from, text: string) => {
    const input = end.getByRole('textbox')
    if ((await input.count()) > 0) await expect(input).toHaveValue(text)
    else await expect(end).toContainText(text)
  }
  const plan = page.getByText(/No fuel stop needed|Recommended stop|Not enough range/).first()
  await expect(plan).toBeVisible()

  await reverse.click()
  await shows(from, 'Bordeaux centre')
  await shows(to, 'My position')
  await expect(plan).toBeVisible()
  await expect(page).toHaveURL(/[?&]a=/)

  await reverse.click()
  await shows(from, 'My position')
  await shows(to, 'Bordeaux centre')
  await expect(plan).toBeVisible()
  await expect(page).not.toHaveURL(/[?&]a=/)
})
