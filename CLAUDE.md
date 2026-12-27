# Plein. — notes for agents

PWA React 18 + TypeScript (strict) + Vite + Leaflet. Cheapest fuel stations
around you and along a route (France · Spain · Andorra · Portugal ·
Luxembourg), deployed on Cloudflare Workers. The app is localized: French is the source locale, and
it lives only in `messages/fr.json`.

## Language

- **French is the source locale and lives in exactly one place**:
  `messages/fr.json`. `messages/en.json`, `messages/es.json`,
  `messages/ca.json` (Catalan, the language of Andorra) and `messages/pt.json`
  translate it. **No bare string literal reaches JSX** — labels, empty states,
  toasts, `aria-label`s, `placeholder`s, `title`s all come from a message
  function.
- **Everything else is English**: type names, union literal values, object
  keys, store fields, constants, function names, message keys, code comments,
  JSDoc/TSDoc, docs and Markdown files, test names and descriptions, GitHub
  issues, pull request titles and bodies, commit messages, and PR/issue
  comments and review replies.
- **English is the reference for naming UI things.** When comments, docs,
  commit messages or PR text refer to a screen, section or label, use its
  `messages/en.json` copy — the Settings « Price source » section, the
  « Directions › » shortcut — never the French name (« réglages »,
  « Données », « Itinéraire »).
- **Em dashes in the catalogs are rare, not banned.** Use one where it is
  the right mark: the brand headline (`app_title`, the page `<title>`, the
  manifest name), the share titles and texts (`share_*`), and a real aside
  or afterthought in running prose (the price disclaimer's « — the detour
  is your call »). It is never a catch-all joiner standing in for the
  punctuation the sentence actually means: a colon when the second part
  explains the first (« Offline: the prices shown may be out of date. »), a
  comma or a new sentence for a follow-up (« Reload the page to carry on.
  Your favorites and settings are kept. »), parentheses for a qualifier
  (« CNG (compressed natural gas) »), and « · » between a status and the
  action that fixes it (« Last known position · refresh »), named without
  « tap »: a mouse reads it too. A lone « — » standing in for a missing
  value is a placeholder, not punctuation, and stays.
- **Never hard-wrap commit messages or PR descriptions.** Write each
  paragraph as one long line and let the renderer wrap; only actual
  paragraph breaks get a newline.
- The **only** admitted French outside the catalog is text a source API
  invents and `serviceLabel()` does not know (the usual gouv services are
  mapped to catalog copy in `src/lib/labels.ts`) and proper nouns (enseignes,
  domain names, `Haute-Garonne`).
- **Debug chrome is exempt from the catalog rule.** The debug overlay
  (`src/components/DebugOverlay.tsx` — Settings › Offline data › Debug
  overlay, or `?debug=1`) and the expanded cache diagnostics in the same
  section are developer tooling: their labels and payloads are English-only
  data meant to be pasted into bug reports, and none of it enters `messages/`.
  The normal Settings rows that lead there (section label, toggle title) are
  user UI and stay in the catalogs. Its « Report » button and the Settings
  « Contact » row both open the bug form in `.github/ISSUE_TEMPLATE/`, whose
  wording asks for that snapshot — the three move together
  (`src/lib/issueReport.ts`).
- **The README is localized too, and by hand.** `README.md` is the English
  source; `README.fr.md`, `README.es.md`, `README.ca.md` and `README.pt.md`
  are full mirrors of it (one per app locale — the exception to « Markdown is
  English »), each opening with the same language-switcher line. **Any edit
  to one README lands in all five in the same commit** — a feature added, a
  data-source row changed, a command renamed. They translate meaning, not
  words: each version reads natively and uses that language's own UI names
  (its `messages/<locale>.json` copy) when it points at a screen or button.
  Screenshots are per-locale too: `npm run build:screenshots` shoots every
  locale's set into `docs/screenshots/<locale>/`, all in the dark theme (a
  line under them names the light theme and the accent colors), and reads
  its selector strings from the catalogs.

## Internationalization

[Paraglide JS](https://paraglidejs.com) is a **devDependency**: a compiler,
not a runtime. `npm run build:messages` turns `messages/{locale}.json` into typed,
tree-shakable functions under `src/paraglide/` (gitignored).

**Anything that reads the generated code needs it compiled first**, and only
`npm run dev` gets that from the Vite plugin. `typecheck`, `test`, `e2e` and
`build` each run `npm run build:messages` from a `pre*` script — `build` included,
because its `tsc -b` runs *before* Vite loads the plugin. A fresh clone that
skips those scripts sees `Cannot find module '../paraglide/messages.js'`.

- Message keys are `area_element_purpose` (`settings_vehicle_section`,
  `sheet_best_choice_nearby`) and compile to `m.settings_vehicle_section()`.
  `tsc` fails on a typo or a missing parameter.
- **Never assemble a sentence from fragments.** Word order and agreement
  differ per language: write one key per whole sentence (see the two
  `sheet_best_choice_*` keys).
- Plurals are catalog variants (CLDR categories) — never `n > 1 ? 's' : ''`.
  French counts 0 as singular.
- Numbers, wall clocks and relative dates go through `Intl` in
  `src/lib/format.ts`. Never hand-roll `.replace('.', ',')`.
- Ids become words in exactly one place: `src/lib/labels.ts`.
- **Pure logic returns data, not copy.** `openStatus()` and
  `selectRouteAnalysis()` return discriminated unions; the view turns them
  into sentences. That keeps `hours.test.ts` / `selectors.test.ts` asserting
  on behaviour.
- The locale is a normal persisted setting inside `plein.settings.v1`, read
  and written by the `custom-appSettings` strategy in `src/lib/locale.ts`.
  Resolution order: explicit choice → browser language → English when the
  browser names only languages the app does not have → French when it names none.
- Adding a locale: add it to `project.inlang/settings.json`, add
  `messages/<locale>.json`, add its name to `localeName()` in `Settings.tsx`,
  add `README.<locale>.md` and its entry in every README's language-switcher
  line.

## Layout: one app, two arrangements

There is no desktop build and no phone frame. The same screens rearrange, and
**`src/lib/layout.ts` is the only place that decides which arrangement is on**
**screen**: `useIsDesktop()` (a `useSyncExternalStore` wrapper over `matchMedia`)
against `DESKTOP_MIN_WIDTH` = 960. Components branch on that boolean in React
rather than on a media query of their own — a duplicated breakpoint in CSS is
how a layout and the components inside it end up disagreeing. The gate is
width, never pointer type: a window gets resized and the layout has to follow.

A phone held sideways (640 to 959 px wide and under 500 px high,
`SIDEWAYS_QUERY`) takes the desktop arrangement: `useIsDesktop()` is true
there. `useSideways()` is for what differs in so little height: no zoom
buttons, the station fiche covers the panel, the panel scrolls as one piece
(its header with its list), the place search takes the screen, and sharing
stays the phone's own (the store asks `DESKTOP_QUERY`, the width alone).

| | phone | desktop |
| --- | --- | --- |
| navigation | `NavBar` (bottom tabs) | `SideNav` (a narrow menu, 84 px) |
| zone card + list | `MapSheet` (dragged) | `ZonePanel` (floating glass panel) |
| fuel and filters | bottom sheet | popover under the fuel button, over the panel |
| place search | full screen over the map | dropdown attached under the field |
| favorites | cards, one column | rows in the floating panel, over a map of them |
| share | the system's sheet, or the clipboard | link copied, and `ShareCard` with its QR code beside the button |
| station fiche | full screen, mini-map header | beside the list from 1280 px, under it below that, no mini-map |
| settings | full screen | in the panel's slot, over the live map |
| route | map fills the stage; the two endpoint fields split ONE line over its top edge (departure left, destination right); setup chips (avoids toggle in place, the tank chip opens the sheet) under them; form → timeline in a bottom sheet, CTA on its bottom edge | map fills the stage; the panel holds the two endpoint fields, stacked, then the options on one line (the tank sliders behind their chip) or the timeline; the page of a stop beside it |

- **Presentation is shared, never forked.** `ZoneCard`, `ZoneList` and
  `ZoneEmpty` are what the phone sheet and the desktop panel both render; the
  sheet passes its drag handle and the pointer handlers its drag-to-close
  needs, the panel passes neither. The gesture engine is the only phone-only
  code. Anything you add to the zone goes in those three components, not in
  one arrangement.
- `selectZoneLead` is the one answer to « does the zone have anything to
  show ». Null means no card, and therefore no list: `ZoneCard` hands over to
  `ZoneEmpty`, the sheet has nothing to expand to, and the desktop panel slot
  hugs that block instead of stretching to the bottom edge — a full-height
  pane of glass around one sentence reads as broken rather than as an empty
  state. The block is shared; the sizing is the slot's call.
- Settings fold what one rarely opens into rows (`FoldSection`): closed at
  each visit, with the value in use on the row. A row whose matter needs the
  reader (location refused, source down, forced offline, debug overlay) says so
  in `C.warn` and opens by itself. The licence credits live in « Price source ».
- On desktop the map runs edge to edge and everything else floats over it in
  one « glass » language: `glass` in `theme.ts` and `StagePanel` are
  the whole vocabulary. `StagePanel` is the panel of MapScreen and of the
  favorites (header, list, station page); RouteScreen puts its
  timeline in the same slot. Opening `/station/:id` keeps the map mounted and
  shows the fiche with the zone list inside that panel: beside it from 1280 px
  of window (`useStationBeside`, the panel grows by `STATION_PAGE_WIDTH`),
  under it below that. A list row opens it
  in one click, and the fiche selects its station on the live map (halo +
  pan to the VISIBLE center) and releases it on close. On a phone the row opens
  the full-screen fiche, and Back lands on the open list where it was
  (`src/lib/listPlace.ts`).
- **On a tablet held upright, the phone's layout does not stretch.** Its
  sheets, the content of the station page and Favorites take `SHEET_WIDTH`
  (`layout.ts`): the whole screen, and 600 px at most, centered, from 700 px
  of width. The map and the tab bar keep the whole width.
- On a phone the station page covers the screen it was opened from, which
  stays mounted under it, hidden and `inert` (`App.tsx`, `PhoneStationPage`):
  rebuilding a map on Back shows it without its ground for a moment. A page
  opened by its link has nothing under it.
- `PANEL_WIDTH`, `PANEL_GAP` and `CONTENT_MAX_WIDTH` live in `layout.ts`. The
  panel is 400 px wide, 360 under 1280 px of window (`--panel-w`, styles.css).
  It holds the search, the fuel, the radius and the filters over the list.
- The floating panel covers the map's LEFT edge, so `MapCanvas` and `RouteMap`
  take a `leftInset` (the measured panel width + gaps) and pad their auto-fits
  with it: the zone circle and the route corridor land centered in the VISIBLE
  part of the map. It is the desktop mirror of the phone sheet's
  `bottomInset`, which desktop passes as 0. On a phone the search, the chips and the
  notice cover the top edge too (`topInset`, measured by `useTopInset`, as the
  route's fields): « the middle of the map » is the middle of what is left.
- **One search field for the whole app** — `PlaceField`
  (`src/components/PlaceField.tsx`): the map's search and the route's
  departure/arrival fields are the SAME component, which owns the geocoder
  debounce, the spinner, the ✕, Enter-takes-the-top-row, the shared history
  rows and both containers: a dropdown under the field on a window, the whole
  screen on a phone. Two things make the phone one work — it is portalled OUT
  of the map's overlay (whose `z-index` opens a stacking context the bottom
  sheet would otherwise win), and its list leaves under the last row the room
  `useVisualViewport()` says the keyboard hides, because a keyboard does not
  shrink the layout viewport and the last rows would sit behind the keys. Being
  open is nav state (`searchOpen` in the store — a target naming WHICH field: `'area'`,
  `'routeFrom'`, `'routeTo'`), so the system Back closes it instead of
  leaving the screen. Callers keep the policy: what a pick does, the map's
  collapsed pill and « Directions › » row shortcut, the route's icons.
- **The user's position is a place their own search offers.** Both route
  endpoint fields carry a « My position » row above the results
  (`onPickCurrentPosition`), and `selectCanPickCurrentPosition` is the one
  rule behind it: a known position, and NEITHER end already on it — a trip
  from here to here is not a trip, and the departure defaults to it. The two
  ends differ in what they keep: the departure is the flag
  (`fromIsCurrentPosition`, « wherever I am », no coordinates in a shared
  link), the arrival freezes the point it was picked at (`toIsCurrentPosition`
  labels it, `toPoint` IS it) — an arrival that followed the next fix would
  walk away while you drive to it.
- **One place history** (`src/state/searchHistory.ts`, persisted as
  `searchHistory`): every field feeds and reads it — a destination picked in
  the route search is offered back by the map's search, and vice versa.
- The route (`src/screens/RouteScreen.tsx`) is ONE shell across setup →
  computing → error → results: only the sheet/panel content swaps, the map
  never remounts, and picking a new endpoint over a finished route drops
  `routeReady` and swaps back to the form (no silent recompute). `MapSheet`
  is a thin wrapper over `SheetShell` (the gesture engine + snap points),
  which the route sheet reuses with its own header/body/footer; anything that
  must not fight the sheet drag (the tank slider) marks itself
  `data-sheet-no-drag`.
- The Leaflet wrappers (`MapCanvas`, `RouteMap`, and a window's
  `FavoritesMap`) share one map shell —
  `useLeafletMap` (`src/lib/leafletMap.ts`): one init, one basemap, one
  keyboard install, one user-takeover rule, one resize/re-fit, inset-aware
  fits. They also share one price-pin markup (`src/lib/pricePin.ts`)
  and one link between rows and pins under the pointer (`src/lib/pinHover.ts`:
  a row carries `data-station-id`, a pin gets its station from
  `setMarkerLabel`).
  Mechanism is shared, policy is not: each wrapper keeps when to fit, on what
  bounds, and its own layers.
- **The map is last in its screen's markup** (`MapScreen`, `RouteScreen`):
  each pin is a stop of Tab, and the search, the chips and the list come
  first. What lies over the map holds its place by `zIndex`, never by order.
- **The basemap is the one thing on the map Leaflet does not draw**
  (`src/lib/tiles.ts`): OpenFreeMap vector tiles (OpenMapTiles schema, the
  `positron` / `dark` styles), rendered by a MapLibre GL
  layer (`@maplibre/maplibre-gl-leaflet`, imported on demand, wrapped by
  `guardedLayer`) inside Leaflet's tile pane, which Leaflet keeps in sync.
  Everything the app draws (pins, circle, route) stays Leaflet. The theme
  swaps the style, never the tiles; an unreachable OpenFreeMap or a device
  without WebGL drops to OSM raster tiles. MapLibre runs one zoom below
  Leaflet (512 px tiles) and overzooms past z14 — the pyramid prefetch and
  the debug grid (`vectorTileZoom`, `tileMapZoom`) both depend on that rule.
  OpenFreeMap names its weekly planet build in the tile path, so the
  prefetch reads the tile template off the live map's TileJSON, never a
  constant. The dark style is restyled as it loads (`transformStyle`) with
  CARTO Dark Matter's own colors, widths and label sizes
  (`src/lib/basemapTone.ts`, by layer id, stops on Leaflet's zoom), so the
  map reads like the CARTO rasters it replaced; tune the dark map there.
  The map's `maxZoom` (19) is set on the map in `useLeafletMap`: no tile
  layer supplies one any more, and a fit on a single point without it zooms
  to Infinity. The onboarding screen starts the renderer chunk, the style,
  the sprite and the base fonts downloading (`preloadBasemap`), so a first
  visit's map does not start from nothing. Only « OpenFreeMap never answered »
  swaps a map to OSM (no style in 12 s, the style failing, repeated tile
  errors, no tile in 25 s after the style) — a sprite or a font range
  failing does not — and the debug overlay's `fallbackReason` says which.
- **The map loads little ahead of the reader** (`prefetchPyramid` in
  `src/lib/tiles.ts`): it is their data plan. Two levels out and one in on the
  vector map, once the prices have landed or failed (`setPricesPending`, said
  by the store), never with data saving or on a slow link
  (`src/lib/warmGate.ts`). The OpenStreetMap fallback warms nothing: its tile
  policy forbids it, beyond the one ring around the view.
- **A card's or sheet's secondary actions are `ActionPill`s**
  (`src/components/ActionPill.tsx`): Share, Edit, Reset, close, deselect,
  favorite in a header, « Settings › » at the end of a summary card. A tonal
  34px pill (round and icon-only, or labelled) inside a 44px hit box, `accent`
  when it acts on the content, `neutral` for the container or a toggle on it;
  a run of them goes in `ActionPills`. Never a bare word or a bare glyph — they
  read as text and are too small to hit. Out of scope: list-row actions and
  controls floating over a map (the map-control idiom).
- App-level notices (`UpdatePrompt`, `FallbackBanner`) are bars at the top of
  `.app-main`, not map controls. The install offer is a bar on the phone only
  (`InstallPrompt`); on desktop it lives at the foot of the side menu with
  the geolocation notice and the app version — permanent chrome, so it never
  covers the map it is offering to install.

## What's new: a hand-written log, one entry per release worth announcing

`src/lib/changelog.ts` holds `CHANGELOG`, newest first: the one place users
are told what changed. Nothing is derived from commits or deploys. An entry
exists because someone wrote it, and **only a release users would notice gets
one**: a performance pass, a refactor or an invisible fix ships silently, with
no entry and no sparkle. Write it in the PR that makes the change, or in one
that groups a few before the next promotion.

- **Short by rule**: a title and at most `MAX_ITEMS` (4) one-sentence bullets,
  the news rather than the inventory; `changelog.test.ts` caps the length in
  every locale. The long version is the entry's `details` link,
  `releaseNotesUrl(id)`: the GitHub Release its promotion publishes, which the
  sheet opens from a round ↗ `ActionPill` on the entry's date line.
- **Production promotion enforces it** (`deploy-production` in
  `.github/workflows/deploy.yml`, through `scripts/whats-new-release.mjs`,
  which reads the log as text before any build). The newest entry at the
  promoted commit, if newer than the last `release-<id>` tag, is this
  release's news: after the deploy the job publishes the `release-<id>` tag
  and a GitHub Release whose body is the entry's English copy over the
  generated list of PRs merged since the previous one. With no new entry the
  run stops unless the `silent` input is ticked; ticking it over an unreleased
  entry stops it too, since the build would show that entry anyway. A rollback
  is a silent promotion.
- An entry is an id (`YYYY-MM-DD`, a `.2` suffix for a second one that day —
  it is both the shown date and what the « seen » mark compares) plus catalog
  keys: `changelog_<id>_title` and one `changelog_<id>_item_<what>` per
  bullet, each a whole sentence, in all five catalogs. Never edit a shipped
  id: users' « seen » marks and its release tag are named after it.
- `changelogSeen` in `plein.settings.v1` is the newest id the user was shown.
  Onboarding stamps it (a newcomer is never told about the app they just
  met); a blob without it predates the log and gets the latest entry only;
  `unseenChangelog()` caps a long absence at `MAX_ANNOUNCED`.
- **Never pushed at the user.** The app is opened at the pump or behind the
  wheel, so unread news is a quiet signal only: `WhatsNewButton`, a small
  sparkle (on a phone, at the far end of the map's chip row; on desktop, a
  « What's new » row at the foot of the side menu, with a ✕ that puts it
  away unread like the install offer's) that wiggles briefly every few
  seconds (`.whatsnew-wiggle`, off under reduced motion — the unread dot
  stays). No bar, no dialog on boot. It appears once the new build runs —
  the update bar's reload or any later cold start — and a tap opens
  `WhatsNewSheet` (phone `ModalSheet`, desktop centered glass card), which
  marks the log seen and removes the sparkle. Being open is nav state
  (`whatsNewOpen`), so Back closes it.
- **The log is a history, not a headline.** `whatsNewOpen` is a
  `WhatsNewView`: from the sparkle it is `'unread'` — the news this session
  announced leads (no « New » badge: the title already says it), and every
  earlier entry waits behind « See earlier changes », unrolled in place;
  from Settings › « What's new » it is `'all'`, the whole history
  open. `splitChangelog()`
  is the one rule (an `'unread'` view with nothing announced falls back to
  the whole history rather than an empty sheet). The August 2026 entries
  were backfilled from the merge history.
- e2e: `BASE_SEED` marks the log read (`changelogSeen: '9999-12-31'`) so the
  sparkle never shifts another spec's layout; `whats-new.spec.ts` drops it with
  `changelogSeen: null`.

## Route: three stages, committed as they land

A route is not one async call. `src/state/routePipeline.ts` is a pure state
machine — geometry, then corridor stations, then the road matrix the fuel-stop
plan runs on — and the store commits each stage as it lands, so the itinerary,
its distance and `RouteMap` appear before any station is known (the stop list
shows placeholders meanwhile).

- **Nothing on screen is ever blanked to compute a replacement.** A recompute
  keeps the previous `route`/`stations` and flips `provisional`; a failed
  stage keeps them too. Only a cold computation shows the awaited-trip
  skeleton or the error block — `RouteScreen`'s phase is `ready` as soon as
  any route STANDS, current key's or the previous one's.
- **A displayed result carries its own `endpoints`.** They are committed with
  the geometry, never read live from `toText` — a stale distance under the
  destination being typed would describe neither trip.
- **Staleness is checked twice**: `routeReq` (a generation counter, which is
  what tells two retries of the same trip apart) and `routeKey()` (endpoints
  rounded to ~11 m + source + `avoidMotorway`/`avoidToll`/`vehicle`).
- **A stage that fails is reported where it failed** and retried alone
  (`retryRoute()` / `retryCorridor()`). Demo geometry or demo stops never
  stand in for a real result.
- The corridor commit reuses the route object the geometry committed —
  `RouteMap` fits once per route identity, and a second fit would land on a
  user pan.
- **The matrix stage never blocks the plan.** The fuel-stop plan (the DP in
  `src/lib/routeOptimizer.ts` over the candidate set `src/lib/routeCandidates.ts`
  thins) always answers on geometric-estimate legs, flagged `estimated` in the
  UI; the one square matrix call per candidate set (`travelMatrixKey`) only
  upgrades the legs to `routed`. `unsupported` (the demo source has no matrix
  backend, by design) is a distinct status from `error` — collapsing them
  would make a real outage invisible. Plan-only inputs (strategy, departure
  tank, pinned stops) re-key at most this stage, never geometry or corridor.
- **The prices of a trip left open are read again on the way back to it**
  (the app in front again, the Route tab reopened, the connection back), past
  the map's `STALE_MS`, behind the stops on screen (`beginRefresh` /
  `commitRefresh`). The stage stays `ready`, so nothing is blanked and picked
  stops stay picked. A failure, or an answer that lost a country, keeps the
  old stops and shows their age (`TripFreshness`).
- The corridor is projected ONCE, at its commit (`projectCorridor` —
  `kmAlong`/`offRouteKm` on `RouteStation`): the projection is
  O(stations × polyline vertices), far too expensive for a selector.
- Stage transitions are announced through one `role="status"` region carrying
  whole catalog sentences (`ribbon_stage_*`), and `src/lib/perf.ts` marks the
  stages so the split is measurable (`route:time-to-geometry` /
  `route:time-to-stations` / `route:time-to-plan`, dev only, asserted in
  `e2e/route-progressive.spec.ts`).

## Storage: four classes, one home each

Every piece of data the app holds belongs to exactly one of these, and the
class decides where it lives, how long it may be shown, and how it is dropped.
Anything that does not fit one of them does not get cached.

| class | data | where | lifetime |
| --- | --- | --- | --- |
| durable, app-owned | settings, filters, favorites, `searchHistory`, `lastPos`, `lastFix`, `lastTrip` (its address, offered for a day), `lastFixAt` | localStorage `plein.settings.v1` | none; shape migrations in `persist.ts` `migrate()` |
| durable, app-owned | station arrays per fetched area | IndexedDB `plein.cache` (`src/data/cacheStore.ts`) | three tiers, below |
| memory | province/district memos, `roadReach`, selector memos, brand POI index, geocode + route LRUs | JS maps | the session |
| static, SW-owned | bundles, icons, fonts, shell, tiles, the basemap's style/sprite/glyphs, `/brands-fr.json`, `/stations-lu.json`, `/brand-icons/*` | Cache Storage (`public/sw.js`) | cache-name version bump + FIFO caps; the tiles also fall to « Clear offline data » |

- **Where the map looks and where the user is are two different values.**
  `lastPos` is the area the map opened on — a searched place included — and
  only warms the cache and frames the first view; `lastFix` is a position
  geolocation actually returned. `hasKnownPos` (`lastFix` present, or a fix
  landed this session) is what gates everything that presents a position as
  the user: the map dot, the lit recentre control, the distances and ETAs,
  the « distance » sort, the route's « My position » departure — its label
  (`routeFromLabel`), its pin on the route map, and the trip itself, which
  asks for a fix rather than departing from the fallback area. Refused or
  still pending on a first visit, the app opens on the default area and
  claims nothing about it.
- **A fix ages** (`src/lib/positionAge.ts`): past 5 min it is asked for again
  when the app returns to the foreground, while it stays open, and before a
  « My position » trip starts (4 s at most). Automatic requests go out only
  where they cannot raise a permission prompt (`canLocateSilently`), and never
  move a searched area. Past 10 min with nothing newer, `selectGeoNotice`
  names it the last known position.
- **Prices never go in the service worker.** `fetchedAt` per fetched area is
  the single source of truth about how old the numbers on screen are; an HTTP
  cache in front of a price API would age them without anything knowing.
- **Three tiers, all off `fetchedAt`** (`src/data/stationsCache.ts`):
  under `STALE_MS` (10 min) the network is not touched at all; under
  `MAX_CACHE_AGE_MS` (7 d) the area paints immediately and revalidates behind,
  the freshness chip naming the day past `REVALIDATE_MS` (6 h) instead of
  saying « N days ago »; beyond, the area is dropped and the app shows its
  loading/error path rather than last week's prices.
- **The index is eager, the payloads are lazy.** `areas` (a few hundred bytes)
  loads at boot so the containment test runs in memory; a station array is read
  only when its area actually matches. `writeStationsCache` stays synchronous
  and `readStationsCache` is async — the `loadedArea` fast path in
  `useStations.ts` must stay synchronous or live circle drags start waiting on IO.
- **Durability is best-effort.** `openCacheStore()` never rejects: a blocked
  open, a private window or a refusing browser yields the in-memory store, and
  the app behaves as before minus persistence. A `QuotaExceededError` sheds
  the oldest area and retries once; a second failure stops persisting for the
  session. `cacheStats()` plus `tileCacheStats()` (`src/lib/tileCache.ts`) are
  what the Settings « Offline data » section renders — the instrumentation is data,
  since the e2e fixture fails on a console error. The tile figure is entries ×
  a flat per-tile average: weighing them would mean reading every cached body.
  The tiles (OpenFreeMap vector tiles, OSM raster on the fallback) are
  requested in CORS mode and the worker stores only `ok`
  responses — a no-cors tile is opaque, its status hidden, and a cached CDN
  error would answer cache-first from then on. « Clear offline data » drops the station areas, the
  favorite prices AND every `plein-tiles-*` cache generation; the service
  worker's other caches (shell, assets, brand data, the basemap's style and
  glyphs) are the app itself, not user data, and stay.
- Seeding a cached area in e2e goes through `seedStationsCache()`
  (`e2e/fixtures.ts`), which writes IndexedDB from a loaded page and expects a
  reload; its record shape mirrors `AreaMeta` and the two have to agree.

## Commands

```sh
npm run build:messages    # compile messages/*.json → src/paraglide (gitignored)
npm run typecheck   # tsc -b --noEmit
npm test            # vitest unit tests (src/**/*.test.ts, node env)
npm run e2e         # Playwright (starts the Vite dev server itself) — see
                    # "Where to run the e2e suite" before running this
npm run e2e:built   # builds, then Playwright on dist/ (e2e-built/)
npm run build       # tsc + vite build
```

## Deploys: merging is not releasing

`.github/workflows/deploy.yml` is the whole pipeline, on one Worker:

- **A pull request** uploads a preview version (`pr-<n>` alias), commented on
  the PR and deleted when it closes (`deploy-cleanup.yml`).
- **A push on `main`** uploads a version under the `staging` alias
  (`staging-plein.<subdomain>.workers.dev`). It takes no production traffic.
- **Production (`plein.zadkiel.fr`) only moves on a manual run** — Actions →
  Deploy → Run workflow, `ref` = the commit to promote (default: the tip of
  `main`; an older commit is a rollback). The job rebuilds that commit and
  refuses one that is not on `main`, or whose Tests run on `main` is not green
  (`untested` overrides it, for an urgent fix), then checks that the site
  answers with that commit (`scripts/promotion.mjs`). Never run `npm run deploy` or dispatch
  that workflow unless the user asked for a production release.
- **Each promotion announces something or says it does not**: a new What's
  new entry is published as the `release-<id>` GitHub Release, and a
  promotion with none needs `silent` ticked (see « What's new » above).

## Push first: CI runs the tests inline

- **Commit and open a pull request as soon as the change is testable** —
  compiles and carries the tests or behavior that would prove it — rather
  than polishing a local stack first. CI (`.github/workflows/tests.yml`)
  runs typecheck, unit tests and the Playwright suite on every PR (a branch
  push alone triggers nothing), so pushing early gets the full verification
  running inline with the rest of the work instead of at the end.
- Running things locally stays welcome as fast validation while iterating —
  `npm run typecheck` and the unit tests you touched are cheap, and a
  narrowly-targeted Playwright spec can pin down a specific failure (see
  « Where to run the e2e suite »). But local runs complement the push, they
  never gate it: push first, keep committing and pushing fixes to the same
  PR as the work progresses, and treat the green CI run as the verification
  step.

## Testing conventions

- **Unit tests (Vitest)** live next to the code (`src/**/*.test.ts`) and use
  `vitest.config.ts` (NOT `vite.config.ts` — the Cloudflare plugin must not
  load under vitest). Pure logic belongs here: the derived selectors in
  `src/state/selectors.ts` (price tiers, recommendation, route strategies,
  autonomy…) and the `src/lib/` helpers are all pure functions — prefer a
  unit test over an e2e test whenever the behavior is computable without a
  browser.
- CI (`.github/workflows/tests.yml`) runs typecheck + unit tests and the
  Playwright suite on every PR and on pushes to `main`.
- **E2e tests (Playwright)** live in `e2e/` and cover UI wiring only. They
  run against the deterministic offline demo dataset
  (`src/data/demo/demoData.ts`, centred on Toulouse) via the `seed` fixture
  in `e2e/fixtures.ts`, which installs the persisted settings blob before
  boot — seed `sourceId`, `favorites`, `lastPos`… instead of clicking
  through setup. Tests needing the French flux mock `**/proxy/fr/**` and
  `**/brands-fr.json` with `page.route`. The fixture fails any test whose
  page logs a console error. It also pins `locale: 'en'` into every seed —
  the assertions read the English catalog, and neither the runner's Chromium
  (asked for `en-US` in `playwright.config.ts`) nor the app's French fallback
  may silently become the reason the suite passes. Override it in a spec's
  `seed` to assert on another language — `locale.spec.ts` drives the
  resolution paths and the other catalogs. Mock payloads and the demo dataset
  stay French: that's data, not UI copy.
- **The browser's clock always reads about midday** (`timezoneId` in
  `playwright.config.ts`): the demo stations have opening hours, and both the
  recommendation and the route plan pass over the closed ones. A spec about
  closed stations sets its own time with `page.clock.setFixedTime`.
- **The suite runs without WebGL** (`--disable-3d-apis` in
  `playwright.config.ts`), so every spec sees the OSM raster fallback: the
  vector basemap renders in software on a GPU-less runner, at a second or so
  per frame, and every drag timed out. `e2e/tiles.spec.ts` turns software
  WebGL back on (`WEBGL_LAUNCH` from `e2e/fixtures.ts`) and is where the
  vector map itself is covered; a new spec about the vector map goes there.
- **The built app has its own few specs** (`e2e-built/`,
  `playwright.built.config.ts`, the `built` CI job): launching, launching
  without a network and changing version, which need the service worker and
  the hashed files the dev server does not have. Each spec serves `dist/`
  itself and can take the host down or deploy a next version under the page.
  Everything else belongs in `e2e/`.
- **A dozen specs also run in WebKit** (Safari's engine, the phone layout) **and
  in Firefox** (the window), every Monday and by hand (`playwright.webkit.config.ts`, `.github/workflows/webkit.yml`), and
  on no pull request but one that touches that check. A spec listed there
  uses nothing only Chromium has (CDP sessions, `clipboard-read`).
- **Two projects, two layouts.** `mobile` (Pixel 7) and `desktop` (1440×900)
  now see genuinely different arrangements, so a spec must say which one it is
  about: `phoneOnly()` / `desktopOnly()` from `e2e/fixtures.ts` gate on the
  project's own viewport against the same 960px number. Reveal the zone list
  through `openZoneList()` / `closeZoneList()` rather than clicking the sheet
  handle — the handle only exists on a phone. Layout-agnostic behaviour (price
  tiers, the recommendation, filters wiring) stays in one spec that runs on
  both; `desktop.spec.ts` covers the desktop arrangement itself.

## Where to run the e2e suite

The full suite runs in CI, whatever the machine: it loads a personal computer
heavily, and on Claude Code cloud sessions it eats most of a turn. So:

- Push the branch, open the PR and let the `e2e` job in
  `.github/workflows/tests.yml` run the Playwright suite, then read the result
  (`playwright-report/` is uploaded as an artifact on failure). Treat the CI
  run as the verification step: don't call the change verified until the job
  is green, and iterate by pushing fixes rather than by re-running in the
  session.
- In the session, run `npm run typecheck`, the unit tests of the files you
  touched (`npx vitest run <file>`), and at most the one Playwright spec you
  are writing or debugging, on one project, with `--workers=1`. Leave repeated
  runs that measure how stable a test is to CI.

### Playwright in the sandbox

For those narrow in-session runs, the pinned Playwright browser build is
absent from the Claude Code cloud sandbox (`Executable doesn't exist … Please
run npx playwright install`). Do NOT download browsers; point the config at
the pre-installed system Chromium instead:

```sh
PLEIN_CHROMIUM=$(which chromium || echo /opt/pw-browsers/chromium) npx playwright test
```

`playwright.config.ts` reads `PLEIN_CHROMIUM` as `launchOptions.executablePath`.
