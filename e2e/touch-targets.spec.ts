import {
  test,
  expect,
  gotoMap,
  openZoneList,
  openRouteSheet,
  pickRoutePlace,
  phoneOnly,
} from './fixtures'

// Icon-only controls sitting next to other tappable or draggable surfaces (the
// sheet handle, the station row, « Edit ») must offer a finger a full target,
// whatever the size of the glyph they draw. The boxes are measured on a phone,
// where a finger is the only pointer.
phoneOnly('touch targets are a phone concern')

// lastFix: the trip departs from « My position », which needs a known fix.
// No first-run bounce of the sheet: Playwright scrolls the stage to reach a
// control that moves, and the boxes measured here with it.
test.use({
  seed: { sourceId: 'demo', onboarded: true, sheetHint: false, lastFix: { lat: 43.6047, lng: 1.4442 } },
})

const MIN_TARGET = 44

async function expectTouchTarget(control: import('@playwright/test').Locator) {
  await expect(control).toBeVisible()
  const box = await control.boundingBox()
  // A box measured on a moving sheet is a difference of two floats: 43.99997
  expect(Math.round(box?.width ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
  expect(Math.round(box?.height ?? 0)).toBeGreaterThanOrEqual(MIN_TARGET)
}

test('the zone card favorite star and deselect control are full touch targets', async ({
  page,
}) => {
  await gotoMap(page)
  const star = page.getByRole('button', { name: /^Add .+ to favorites$/ }).first()
  await expectTouchTarget(star)
  // The enlarged box still toggles the favorite, not the sheet handle above it
  await star.click()
  await expect(
    page.getByRole('button', { name: /^Remove .+ from favorites$/ }).first(),
  ).toBeVisible()

  await page.getByRole('button', { name: /^Garage Morel, / }).dispatchEvent('click')
  await expect(page.getByText('Selected station')).toBeVisible()
  const deselect = page.getByRole('button', { name: 'Deselect the station' })
  await expectTouchTarget(deselect)
  await deselect.click()
  await expect(page.getByText(/The best choice/).first()).toBeVisible()
})

/** A box on paper is not a target if a neighbour paints over part of it:
    every point of a 3×3 grid across the box must hit-test to the control. */
async function expectUncovered(control: import('@playwright/test').Locator) {
  // A sheet slides in: a box read on the way is somewhere else by the time it is probed
  await control.evaluate((el) =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => (a.effect as KeyframeEffect | null)?.target?.contains(el))
        .map((a) => a.finished),
    ),
  )
  const box = await control.boundingBox()
  if (!box) throw new Error('control has no box')
  const handle = await control.elementHandle()
  for (const fx of [0.1, 0.5, 0.9]) {
    for (const fy of [0.1, 0.5, 0.9]) {
      const owned = await handle!.evaluate(
        (el, [x, y]) => {
          const hit = document.elementFromPoint(x, y)
          return hit != null && el.contains(hit)
        },
        [box.x + box.width * fx, box.y + box.height * fy],
      )
      expect(owned, `point (${fx}, ${fy}) of the box`).toBe(true)
    }
  }
}

test('the route header share and edit controls are full touch targets', async ({ page }) => {
  test.slow() // a route compute
  await gotoMap(page)
  await page.getByText('Route', { exact: true }).click()
  await pickRoutePlace(page, 'to', 'Bordeaux', 'Bordeaux centre')
  await expect(page.getByText('No fuel stop needed').first()).toBeVisible({ timeout: 30_000 })
  await openRouteSheet(page)
  const share = page.getByRole('button', { name: 'Share the trip' })
  const edit = page.getByRole('button', { name: 'Edit', exact: true })
  for (const control of [share, edit]) {
    await expectTouchTarget(control)
    await expectUncovered(control)
  }
  // A finger near the edge of the enlarged box still edits the trip
  const box = (await edit.boundingBox())!
  await page.touchscreen.tap(box.x + box.width - 4, box.y + box.height - 4)
  await expect(edit).toBeHidden()
  await expect(page.getByRole('button', { name: 'Compare the stations along the route' })).toBeVisible()
})

/** The visible buttons and sliders a finger reaches over less than 44 px, by name. Probed
    point by point: the area is larger than the box, and stops at a neighbour. */
const smallTargets = (page: import('@playwright/test').Page) =>
  page.evaluate(() => {
    const owns = (el: Element, x: number, y: number) =>
      el.contains(document.elementFromPoint(x, y))
    const reach = (el: Element, x: number, y: number, dx: number, dy: number) => {
      let n = 0
      while (n < 24 && owns(el, x + dx * (n + 1), y + dy * (n + 1))) n++
      return n
    }
    return [...document.querySelectorAll('button, [role=button], input[type=range]')].flatMap((el) => {
      const b = el.getBoundingClientRect()
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
      if (!b.width || !owns(el, x, y)) return []
      const w = reach(el, x, y, -1, 0) + reach(el, x, y, 1, 0) + 1
      const h = reach(el, x, y, 0, -1) + reach(el, x, y, 0, 1) + 1
      // Less for a large control the screen cuts, and for the handle of a
      // sheet: it runs the whole width, and the sheet drags around it
      const min = Math.min(b.width, b.height) >= 44 || el.matches('div[aria-expanded], [aria-label="Close"]') ? 32 : 44
      return w < min || h < min ? [`${el.getAttribute('aria-label') ?? el.textContent} ${w}x${h}`] : []
    })
  })

test('small controls answer around their drawing', async ({ page }) => {
  await gotoMap(page)
  await expect.poll(() => smallTargets(page)).toEqual([])
  await openZoneList(page)
  await expect.poll(() => smallTargets(page)).toEqual([])
  await page.goto('/')
  await page.getByTitle('Filters').first().click()
  await expect.poll(() => smallTargets(page)).toEqual([])
})

test('the sliders of the settings answer around their drawing, which stays in place', async ({ page }) => {
  await page.goto('/settings')
  const slider = page.getByRole('slider', { name: 'Tank', exact: true })
  await expect(slider).toBeVisible()
  await slider.evaluate((el) => el.scrollIntoView({ block: 'center' }))
  await expect.poll(async () => (await smallTargets(page)).filter((t) => /Tank|consumption/.test(t))).toEqual([])
  await expect(page.getByRole('slider', { name: 'Average consumption', exact: true })).toBeInViewport()

  // As high on the page as a slider with the height the browser gives it
  const height = () => slider.evaluate((el) => el.parentElement!.getBoundingClientRect().height)
  const enlarged = await height()
  await page.addStyleTag({ content: "input[type='range'] { height: 16px !important; margin-block: 2px !important; vertical-align: baseline !important }" })
  expect(await height()).toBe(enlarged)
})

test('the station page, the favorites and the search answer around their drawing', async ({ page }) => {
  await gotoMap(page)
  await openZoneList(page)
  await page.getByTestId('zone-row').first().click()
  await page.getByRole('button', { name: 'Add to favorites', exact: true }).click()
  await expect.poll(() => smallTargets(page)).toEqual([])
  await page.goto('/favorites')
  await expect(page.getByTestId('favorite-row')).toBeVisible()
  await expect.poll(() => smallTargets(page)).toEqual([])
  await page.goto('/')
  await page.getByLabel('Search a place').click()
  await page.getByPlaceholder('Town, address…').fill('Bordeaux')
  await expect(page.getByTestId('place-row').first()).toBeVisible()
  await expect.poll(() => smallTargets(page)).toEqual([])
})

test('the filters sheet « Reset » is a full touch target', async ({ page }) => {
  await gotoMap(page)
  await page.getByTitle('Filters').first().click()
  const reset = page.getByRole('button', { name: 'Reset', exact: true })
  await expectTouchTarget(reset)
  await expectUncovered(reset)
})
