import { test, expect } from './fixtures'
import type { Page } from '@playwright/test'

// Two tabs share one storage: neither may write its older copy of a list over
// what the other one added.

test.use({
  seed: { sourceId: 'demo', onboarded: true, lastPos: { lat: 43.6047, lng: 1.4442 } },
})

const stored = (page: Page) =>
  page.evaluate(() =>
    (JSON.parse(localStorage['plein.settings.v1']).favorites ?? []).map((f: { id: string }) => f.id),
  )
const star = (page: Page) => page.getByRole('button', { name: 'Add to favorites' })
const unstar = (page: Page) => page.getByRole('button', { name: 'Remove from favorites' })

test('a favorite added in one tab survives the other', async ({ page, context }) => {
  await page.goto('/station/su')
  await expect(star(page)).toBeVisible()
  const other = await context.newPage()
  await other.goto('/station/te')

  await star(other).click()
  await expect.poll(() => stored(page)).toEqual(['te'])
  await star(page).click()
  await expect.poll(() => stored(page)).toEqual(['te', 'su'])

  // And each tab shows what the other one did
  await other.goto('/station/su')
  await unstar(other).click()
  await expect(star(page)).toBeVisible()
  expect(await stored(page)).toEqual(['te'])
})

test('a browser that refuses to store still keeps the favorites of the visit', async ({ page }) => {
  await page.goto('/station/su')
  await expect(star(page)).toBeVisible()
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException('full', 'QuotaExceededError')
    }
  })
  await star(page).click()
  await expect(unstar(page)).toBeVisible()
  await unstar(page).click()
  await expect(star(page)).toBeVisible()
})
