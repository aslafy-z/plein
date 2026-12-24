import { test as base, expect, type Locator, type Page } from '@playwright/test'

// Tests run against the deterministic demo data source by default; `seed` is
// the persisted settings blob installed before the app boots. Storage is only
// cleared on the first load of each test — reloads must keep app state.
type Options = {
  seed: Record<string, unknown>
  /** Errors a spec causes on purpose, on top of the ones always ignored */
  expectedErrors: RegExp | null
}

// The app picks its language from the browser unless the blob names one.
// Assertions here read English, so the locale is pinned for every test rather
// than left to depend on the browser's — `playwright.config.ts` happens to ask
// for en-US too, and one of those two must not silently become the reason the
// suite passes (the app's own fallback is French, the source locale). A spec
// picks another language through `seed`, or drops the pin entirely with
// `locale: null` to exercise the detection path.
//
// The What's new log is marked as read up to a date no entry will reach, so
// the sparkle it puts on the map for returning users (src/lib/changelog.ts)
// never shifts the layout under a spec that isn't about it. `whats-new.spec.ts` drops the
// mark with `changelogSeen: null`.
const BASE_SEED = { locale: 'en', changelogSeen: '9999-12-31' }

/** A `null` in a seed means « absent from the blob » — `locale: null` is « no
    explicit choice », not « choose null » */
function dropNulls(settings: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(settings).filter(([, v]) => v != null))
}

// The French geocoder is ONE endpoint serving two indexes, told apart by the
// `index` query parameter alone: addresses (the BAN) and points of interest.
// A spec mocks each through its own pattern — a bare `**/proxy/geopf/**` would
// answer both calls with one payload.
export const GEOPF_ADDRESS = '**/proxy/geopf/**index=address*'
export const GEOPF_POI = '**/proxy/geopf/**index=poi*'

export const test = base.extend<Options>({
  seed: [{ sourceId: 'demo', onboarded: true }, { option: true }],

  expectedErrors: [null, { option: true }],

  page: async ({ page, seed, expectedErrors, browserName }, use) => {
    // Network noise (including the dev server's HMR socket) is expected when
    // a spec cuts the source or goes offline. The last two are WebKit's words.
    const ignored =
      /net::|Failed to load resource|ERR_|WebSocket|access control checks|Could not connect/
    const isKnown = (text: string) => ignored.test(text) || expectedErrors?.test(text)
    const errors: string[] = []
    page.on('pageerror', (e) => {
      if (!isKnown(String(e))) errors.push(String(e))
    })
    page.on('console', (m) => {
      if (m.type() === 'error' && !isKnown(m.text())) errors.push(m.text())
    })

    // WebKit has no switch to run without WebGL (`launchOptions` in
    // playwright.config.ts)
    if (browserName === 'webkit')
      await page.addInitScript(() => {
        const real = HTMLCanvasElement.prototype.getContext
        HTMLCanvasElement.prototype.getContext = function (
          this: HTMLCanvasElement,
          kind: string,
          ...rest: unknown[]
        ) {
          return /webgl/.test(kind) ? null : Reflect.apply(real, this, [kind, ...rest])
        } as typeof real
      })

    await page.addInitScript((settings) => {
      if (sessionStorage.getItem('e2e-init')) return
      sessionStorage.setItem('e2e-init', '1')
      localStorage.clear()
      localStorage.setItem('plein.settings.v1', JSON.stringify(settings))
    }, dropNulls({ ...BASE_SEED, ...seed }))

    // France's point-of-interest index rides along with every address search.
    // Specs mock the addresses and assert on the exact rows, so this one
    // answers empty unless a spec routes it itself (a later route wins) — left
    // alone it would reach the live index through the dev proxy. Only where a
    // spec leaves the demo source, which never asks it: a route puts EVERY
    // request of the page through the test process, map tiles included, and
    // the frame-timing specs (map-keyboard) run on the demo source.
    if (seed.sourceId !== 'demo') {
      await page.route(GEOPF_POI, (route) =>
        route.fulfill({ json: { type: 'FeatureCollection', features: [] } }),
      )
    }

    await use(page)

    expect(errors, 'the page must not throw').toEqual([])
  },
})

// ── Pre-seeding the durable station cache ────────────────────────────────────
// The settings blob goes in through `addInitScript`, but the station cache is
// IndexedDB (src/data/cacheStore.ts) and a write to it cannot be made to land
// before the app's own `open()` from a document-start script. So it is written
// from a page already on the origin, and the caller reloads into it.
//
// The record shape below mirrors `AreaMeta` / `areaKey` in
// src/data/stationsCache.ts — the two have to agree, and a mismatch shows up
// as a seeded area the app simply never finds.
export interface SeededArea {
  source: string
  center: { lat: number; lng: number }
  /** Radius the fetch is claimed to have covered, in km */
  fetchRadiusKm: number
  /** How old the data should look — what makes an aged area testable at all */
  ageMs: number
  stations: Record<string, unknown>[]
}

export async function seedStationsCache(
  page: import('@playwright/test').Page,
  areas: SeededArea[],
) {
  // The app boots on this load too; only the origin matters here, so it need
  // not be waited out.
  await page.goto('/', { waitUntil: 'domcontentloaded' })
  await page.evaluate(async (seeded) => {
    // Same version and store names as src/data/cacheStore.ts — a lower version
    // here would fail to open once the app has upgraded the database.
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('plein.cache', 2)
      req.onupgradeneeded = () => {
        for (const name of ['areas', 'payloads', 'favoritePrices']) {
          if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name)
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['areas', 'payloads'], 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      for (const area of seeded) {
        const key = `${area.source}|${area.center.lat.toFixed(4)},${area.center.lng.toFixed(4)}`
        tx.objectStore('payloads').put(area.stations, key)
        tx.objectStore('areas').put(
          {
            key,
            source: area.source,
            center: area.center,
            fetchRadiusKm: area.fetchRadiusKm,
            fetchedAt: Date.now() - area.ageMs,
            stationCount: area.stations.length,
            bytes: area.stations.length * 400,
          },
          key,
        )
      }
    })
    db.close()
  }, areas)
}

/** Favorites whose diesel this device has read before: [price, time], oldest first */
export async function seedFavoritePrices(
  page: import('@playwright/test').Page,
  favorites: { id: string; diesel: [number, number][] }[],
) {
  // Not a page of the app: leaving one writes its own prices over these
  await page.goto('/robots.txt')
  await page.evaluate(async (seeded) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('plein.cache', 2)
      req.onupgradeneeded = () => {
        for (const name of ['areas', 'payloads', 'favoritePrices']) req.result.createObjectStore(name)
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['favoritePrices'], 'readwrite')
      tx.oncomplete = () => resolve()
      tx.onabort = () => reject(tx.error)
      for (const { id, diesel } of seeded) {
        const [value, fetchedAt] = diesel[diesel.length - 1]
        const seen = { diesel: diesel.map(([v, at]) => ({ milli: Math.round(v * 1000), at })) }
        tx.objectStore('favoritePrices').put({ id, prices: { diesel: { value } }, fetchedAt, seen }, id)
      }
    })
    db.close()
  }, favorites)
}

// The zone card appearing means stations are loaded and the map is live.
/**
 * Launch options that give the page WebGL — software WebGL, on a GPU-less
 * runner. The suite runs without it (playwright.config.ts: the vector
 * basemap renders at a second or so per frame in software, and every drag
 * timed out), so the specs about the vector map itself opt back in with
 * `test.use({ launchOptions: WEBGL_LAUNCH })` at the top of the file.
 */
export const WEBGL_LAUNCH = {
  executablePath: process.env.PLEIN_CHROMIUM || undefined,
  args: ['--enable-unsafe-swiftshader'],
}

/**
 * The heading of the zone's card. It says « near you » only where a position
 * is known (`lastFix` in the seed): specs that are not about that take either.
 */
export const ZONE_HEADING = /^The best choice (near you|in this area)$/

export async function gotoMap(page: import('@playwright/test').Page) {
  await page.goto('/')
  await expect(page.getByText(ZONE_HEADING)).toBeVisible({ timeout: 15_000 })
}

// ── Which arrangement is under test ──────────────────────────────────────────
// The suite runs two projects, and they no longer see the same layout: below
// this width the zone is a bottom sheet dragged over the map, above it a panel
// docked beside it (src/lib/layout.ts — the two numbers must agree).
export const DESKTOP_MIN_WIDTH = 960

/**
 * Restricts a spec to the phone arrangement — for the gestures a window has
 * no equivalent of (dragging a sheet open, flicking it shut, tapping the
 * dimmed map behind it). Reads the project's own viewport rather than its
 * name, so renaming a project can't silently un-skip anything.
 *
 * Call at file or describe scope, before the tests.
 */
export function phoneOnly(reason = 'gesture of the phone arrangement — a window docks the list') {
  test.skip(({ viewport }) => viewport != null && viewport.width >= DESKTOP_MIN_WIDTH, reason)
}

/** The mirror image: a spec about the desktop arrangement only */
export function desktopOnly(reason = 'the desktop arrangement — a phone has no room for it') {
  test.skip(({ viewport }) => viewport == null || viewport.width < DESKTOP_MIN_WIDTH, reason)
}

/**
 * Reveal the zone's station list. On a phone it is what the bottom sheet
 * expands into, so its handle has to be tapped and the open animation waited
 * out; on a window it is docked beside the map and already on screen.
 */
export async function openZoneList(page: import('@playwright/test').Page) {
  const handle = page.getByRole('button', { name: /list of stations/ })
  if ((await handle.count()) === 0) {
    await expect(page.getByTestId('zone-list')).toBeVisible()
    return
  }
  await handle.click()
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await page.waitForTimeout(400) // the height transition (.3s) — rows must not move under a click
}

/** The reverse: collapse the sheet on a phone, nothing to do on a window. */
export async function closeZoneList(page: import('@playwright/test').Page) {
  const scrim = page.getByRole('button', { name: 'Close the list' })
  if ((await scrim.count()) === 0) return
  // The scrim spans the whole stage but the expanded sheet (above it) covers
  // its center — Playwright's default click point. Tap near the top, on the
  // strip of dimmed map the sheet never reaches (≥ 64px stays free).
  await scrim.click({ position: { x: 40, y: 30 } })
  await expect(page.getByRole('button', { name: /list of stations/ })).toHaveAttribute(
    'aria-expanded',
    'false',
  )
}

/**
 * Fill a route endpoint field and pick a suggestion. The fields share the
 * map's search: on a window they are live inputs over the map (dropdown
 * attached under the box); on a phone each is a trigger opening the shared
 * full-screen search first.
 */
export async function pickRoutePlace(
  page: import('@playwright/test').Page,
  field: 'from' | 'to',
  text: string,
  pickLabel: string | RegExp,
) {
  // The input's placeholder and the phone trigger's aria-label are two
  // different catalog keys for the departure (« From » vs « Departure »).
  // A window's empty destination asks « Where to? ».
  const placeholder = field === 'from' ? 'From' : /^(Destination|Where to\?)$/
  const trigger = field === 'from' ? 'Departure' : 'Destination'
  const input = page.getByPlaceholder(placeholder)
  if ((await input.count()) === 0) {
    await page.getByRole('button', { name: new RegExp(`^${trigger}(: |$)`) }).click()
    await expect(input).toBeVisible()
  }
  await input.fill(text)
  const suggestion = page.getByTestId('search-suggestions').getByText(pickLabel).first()
  await expect(suggestion).toBeVisible({ timeout: 15_000 })
  await settled(suggestion)
  await suggestion.click()
}

/** The setup form of a trip with no destination: a button asks for one on a
    phone, the empty field itself in a window. */
export const tripForm = (page: import('@playwright/test').Page) =>
  page.getByRole('button', { name: 'Where to?' }).or(page.getByPlaceholder('Where to?'))

/** The trip on screen is this one: its title on a phone, the two ends of its
    timeline in a window, where the fields are the title */
export async function expectTrip(
  page: import('@playwright/test').Page,
  from: string,
  to: string,
  timeout = 30_000,
) {
  const says = (page.viewportSize()?.width ?? 0) >= 960 ? [`From · ${from}`, `Arrival · ${to}`] : [`${from} → ${to}`]
  for (const text of says) await expect(page.getByText(text, { exact: true }).first()).toBeVisible({ timeout })
}

/** Favorites with none saved: what both arrangements say */
export const emptyFavorites = (page: import('@playwright/test').Page) =>
  page.getByText('No favorites yet')

/**
 * Reveal the route sheet's expanded content (the form, or the timeline). On
 * a phone the collapsed sheet only shows its lead and the CTA; on a window
 * the floating panel already shows everything. The two aria labels share the
 * « the route details » phrase, so one locator survives the toggle.
 */
export async function openRouteSheet(page: import('@playwright/test').Page) {
  const handle = page.getByRole('button', { name: /the route details/ })
  if ((await handle.count()) === 0) return
  await handle.click()
  await expect(handle).toHaveAttribute('aria-expanded', 'true')
  await page.waitForTimeout(400) // the height transition (.3s)
}

/** The sliders of the tank: in the phone's open sheet, behind the chip that
    names the level in a window */
export async function openTripTank(page: import('@playwright/test').Page) {
  await openRouteSheet(page)
  const slider = page.getByRole('slider', { name: 'Tank at departure' })
  if ((await slider.count()) === 0) await page.getByRole('button', { name: /^Tank \d+\s%$/ }).click()
  await expect(slider).toBeVisible()
  await settled(slider)
}

/** Collapse the route sheet on a phone (the expanded sheet covers the
    endpoint fields); nothing to do on a window. */
export async function closeRouteSheet(page: import('@playwright/test').Page) {
  const handle = page.getByRole('button', { name: /the route details/ })
  if ((await handle.count()) === 0) return
  if ((await handle.getAttribute('aria-expanded')) !== 'true') return
  await handle.click()
  await expect(handle).toHaveAttribute('aria-expanded', 'false')
  await page.waitForTimeout(400)
}

/**
 * Zoom the map has landed on, read from the `data-zoom` the map publishes on
 * its container (MapCanvas). The attribute is absent while a zoom animation
 * runs, so this waits for the map to settle rather than reporting a level it
 * is only passing through.
 */
export async function mapZoom(page: import('@playwright/test').Page) {
  const landed = await page.waitForFunction(() => {
    const z = document.querySelector('.leaflet-container[data-zoom]')?.getAttribute('data-zoom')
    return z == null ? null : { zoom: Number(z) }
  })
  return (await landed.jsonValue()).zoom
}

export { expect }

/**
 * Waits until nothing that carries this element, or that it carries, moves any
 * more. Under a click in a sheet still sliding up, press and release fall on
 * two rows and neither is chosen. A person is never that fast.
 */
export async function settled(locator: Locator) {
  await locator.evaluate((el) =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => {
          const { target } = a.effect as KeyframeEffect
          // A spinner never ends
          const ends = Number.isFinite(a.effect!.getComputedTiming().endTime)
          return ends && target && (target.contains(el) || el.contains(target))
        })
        .map((a) => a.finished),
    ),
  )
}

/** The map's fuel chip, while it shows this fuel */
export const fuelChip = (page: import('@playwright/test').Page, fuel: string) =>
  page.getByRole('button', { name: `Fuel: ${fuel}, change`, exact: true })

/** Choose a fuel in the list the map's chip opens */
export async function pickFuel(page: import('@playwright/test').Page, fuel: string) {
  await page.getByRole('button', { name: /^Fuel: .*, change$/ }).click()
  const list = page.getByRole('dialog', { name: 'Fuel' })
  await settled(list)
  await list.getByText(fuel, { exact: true }).click()
  await expect(list).toHaveCount(0)
}

/** Leave the welcome screen the way a newcomer does: a fuel, then a button */
export async function leaveWelcome(
  page: import('@playwright/test').Page,
  button: 'Get started' | 'Continue without location' = 'Continue without location',
  fuel = 'Diesel',
) {
  await page.getByRole('button', { name: fuel, exact: true }).click()
  await page.getByRole('button', { name: button, exact: true }).click()
}

/** The dots seen in these rows with nothing on their right, on their own line.
    Those of a name do not count: it is one text, cut where it is full. */
export const loneDots = (page: Page, testId: string) =>
  page.getByTestId(testId).evaluateAll((rows) =>
    rows.flatMap((row) => {
      const marks: { text: string; box: DOMRect; line: Element; shown: boolean }[] = []
      const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const parent = node.parentElement!
        if (getComputedStyle(parent).webkitLineClamp !== 'none') continue
        const clip = parent.closest('[style*="clip-path"]')?.getBoundingClientRect()
        ;[...node.textContent!].forEach((text, i) => {
          if (!text.trim()) return
          const range = document.createRange()
          range.setStart(node!, i)
          range.setEnd(node!, i + 1)
          const box = range.getBoundingClientRect()
          marks.push({ text, box, line: parent.closest('div')!, shown: !clip || box.right > clip.left })
        })
      }
      return marks
        .filter((dot) => dot.text === '·' && dot.shown)
        .filter(
          (dot) =>
            !marks.some(
              (other) =>
                other !== dot &&
                other.line === dot.line &&
                other.box.left >= dot.box.right &&
                Math.abs(other.box.top - dot.box.top) < 4,
            ),
        )
        .map(() => row.textContent!)
    }),
  )

/** The Filters button of the map, with this many filters on, or any number */
export const filtersChip = (page: Page, active?: number) =>
  page.getByRole('button', {
    name: active == null ? /^Filters(, \d+ active)?$/ : active ? `Filters, ${active} active` : 'Filters',
    exact: true,
  })

/** Unfolds a section of Settings: 'location', 'discounts', 'source', 'offline' or 'contact' */
export async function unfold(page: Page, section: string) {
  const row = page.getByTestId(`fold-${section}`)
  await expect(row).toBeVisible()
  if ((await row.getAttribute('aria-expanded')) === 'false') await row.click()
  await expect(row).toHaveAttribute('aria-expanded', 'true')
}
