import { test, expect, desktopOnly } from './fixtures'

// A tablet on its side has the arrangement of a window, and a finger.

desktopOnly()

test.use({ hasTouch: true, viewport: { width: 1180, height: 820 }, seed: { sourceId: 'demo', onboarded: true } })

test('the crosses of the trip fields answer a finger over 44 px', async ({ page }) => {
  await page.goto('/route?a=43.6047,1.4442&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux')
  for (const name of ['Clear the departure', 'Clear the destination']) {
    const cross = page.getByRole('button', { name })
    await expect(cross).toBeVisible()
    const missed = await cross.evaluate((el) => {
      const b = el.getBoundingClientRect()
      const [x, y] = [b.x + b.width / 2, b.y + b.height / 2]
      return [[-21, 0], [21, 0], [0, -21], [0, 21]].filter(
        ([dx, dy]) => !el.contains(document.elementFromPoint(x + dx, y + dy)),
      )
    })
    expect(missed, name).toEqual([])
  }
})
