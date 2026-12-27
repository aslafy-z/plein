import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { FuelId, Route, RouteStation, Station } from '../data/types'
import { fmtPrice } from '../lib/format'
import {
  beginGeometry,
  beginMatrix,
  commitCorridor,
  commitGeometry,
  commitMatrix,
  initialRouteState,
  type RouteState,
  type RouteTrip,
} from './routePipeline'
import { INDEPENDENT_BRAND_ID } from '../lib/brandIcons'
import { pricesEndLabel, stageSentence } from '../screens/RouteTimeline'
import { m } from '../paraglide/messages.js'
import {
  answersTag,
  CROW_ROAD_FACTOR,
  effectiveFuel,
  expectedFuels,
  effectivePrice,
  priceCents,
  priceTier,
  reachFrom,
  roadReachOf,
  selectAnswerableTags,
  selectFrenchTagGap,
  selectRangeLimitKm,
  selectByPrice,
  selectFocusLeftOut,
  selectFocusStation,
  selectMapStations,
  selectPriceRange,
  selectPriceStats,
  selectSorted,
  selectPlanCandidates,
  selectReachCandidates,
  selectRecommended,
  selectEffectiveSort,
  selectDepartAt,
  selectRouteAnalysis,
  selectTripStopAction,
  tripName,
  selectRouteOptions,
  selectVisible,
  routeDeparturePoint,
  routeFromLabel,
  routeToLabel,
  selectCanPickCurrentPosition,
  selectDepartureMissing,
  selectSearchedPlace,
  selectTripOriginKnown,
  searchOutOfReach,
  stationTrip,
  travelMatrixKey,
  selectZoneBrandCounts,
  selectNearestOutside,
  selectStopGap,
  priceGap,
  selectZoneHasList,
  selectAllAtMaximum,
  selectZoneRows,
  selectZoneTag,
  loadedStationTier,
  routeStationTier,
  selectFuelOffer,
  stationName,
  selectTripFuelOffer,
  fuelListScope,
  selectZoneFuels,
  stationTier,
  selectZoneLoading,
  selectZoneOutageCount,
  sortFavoriteRows,
  effectiveFavSort,
  type AppStore,
  type RouteMode,
} from './store'

// ── Fixtures ─────────────────────────────────────────────────────────────────
const BASE = { lat: 43.6047, lng: 1.4442 }
/** Point `km` kilometres north of the base position (1° lat ≈ 111 km) */
const north = (km: number) => ({ lat: BASE.lat + km / 111, lng: BASE.lng })

function station(over: Partial<Station> & { id: string }): Station {
  return {
    name: `Station ${over.id}`,
    init: 'ST',
    lat: BASE.lat,
    lng: BASE.lng,
    address: '',
    city: '',
    prices: {},
    tags: [],
    services: [],
    highway: false,
    ...over,
  }
}

const diesel = (value: number) => ({ diesel: { value } })

/** Minimal AppStore stub — only the fields the pure selectors read. */
function app(over: Partial<AppStore> = {}): AppStore {
  return {
    fuel: 'diesel' as FuelId,
    radius: 5,
    brandSel: [],
    brandDiscounts: {},
    serviceTags: {},
    sort: 'price',
    userPos: BASE,
    searchPos: BASE,
    hasKnownPos: true,
    hoursAt: Date.now(),
    departAt: null,
    focusStationId: null,
    stations: { status: 'ready', data: [], activeSource: 'demo', refreshing: false },
    roadReach: {},
    consumption: 6.5,
    tank: 50,
    startTankPct: 70,
    arrivalTankPct: 0,
    routeMode: 'balanced',
    plannedStops: {},
    routeState: initialRouteState,
    sourceId: 'demo',
    vehicle: 'car',
    avoidMotorway: false,
    avoidToll: false,
    fromPoint: null,
    toPoint: null,
    ...over,
  } as AppStore
}

// ── Fuel substitution ────────────────────────────────────────────────────────
describe('expectedFuels', () => {
  it('names the fuels of the country the station is in', () => {
    const at = (id: string) => expectedFuels(station({ id }))
    expect(at('fr-1')).toEqual(['diesel', 'e10', 'e85'])
    expect(at('lu-1')).toEqual(['diesel', 'e10'])
    for (const id of ['es-1', 'ad-1', 'pt-1', 'fr-20137007']) expect(at(id)).toEqual(['diesel'])
    // The demo stations are French ones
    expect(at('su')).toEqual(['diesel', 'e10', 'e85'])
  })
})

describe('effectiveFuel', () => {
  it('lets Spanish and Andorran SP95 stand in for E10, never the reverse', () => {
    const es = station({ id: 'es-1', prices: { unleaded95: { value: 1.6 } } })
    const ad = station({ id: 'ad-1', prices: { unleaded95: { value: 1.5 } } })
    const fr = station({ id: 'fr-1', prices: { unleaded95: { value: 1.7 } } })
    expect(effectiveFuel(es, 'e10')).toBe('unleaded95')
    expect(effectiveFuel(ad, 'e10')).toBe('unleaded95')
    // French stations list both fuels separately — no substitution
    expect(effectiveFuel(fr, 'e10')).toBeNull()
    // An SP95-only engine must not be sent to an E10 pump
    const espE10 = station({ id: 'es-2', prices: { e10: { value: 1.55 } } })
    expect(effectiveFuel(espE10, 'unleaded95')).toBeNull()
    expect(effectivePrice(es, 'e10')?.value).toBe(1.6)
  })

  it('does so in Corsica, on the map and along a trip, and not on the mainland', () => {
    const sp95 = (id: string, km: number) => ({
      ...corridorStation(id, 1.8, km),
      prices: { unleaded95: { value: 1.8 } },
    })
    const zoneOf = (id: string) =>
      selectVisible(
        app({
          fuel: 'e10',
          radius: 5,
          stations: { status: 'ready', data: [sp95(id, 1)], activeSource: 'fr', refreshing: false },
        }),
      ).map((s) => s.id)
    expect(zoneOf('fr-20137007')).toEqual(['fr-20137007'])
    expect(zoneOf('fr-2000005')).toEqual([])
    expect(zoneOf('fr-31200001')).toEqual([])

    const planOf = (id: string) =>
      selectRouteAnalysis(
        routeApp({ fuel: 'e10', startTankPct: 20, routeState: readyState([sp95(id, 40)]) }),
      )
    expect(planOf('fr-20137007').planStops.map((p) => p.station.id)).toEqual(['fr-20137007'])
    expect(planOf('fr-31200001').plan?.status).toBe('infeasible')
  })
})

// ── Zone filtering ───────────────────────────────────────────────────────────
describe('selectVisible', () => {
  const zone = [
    station({ id: 'near', ...north(1), prices: diesel(1.7), tags: ['open24h', 'carWash'], brand: 'Intermarché' }),
    station({ id: 'mid', ...north(4), prices: diesel(1.8), tags: ['open24h'] }),
    station({ id: 'far', ...north(12), prices: diesel(1.6), tags: ['open24h', 'carWash'] }),
    station({ id: 'nofuel', ...north(2), prices: { e10: { value: 1.8 } } }),
  ]

  it('names no station past what a partial answer knows, and keeps its pins', () => {
    const partial = (over: Partial<AppStore['stations']> = {}) => ({
      status: 'ready' as const,
      data: zone,
      activeSource: 'demo' as const,
      refreshing: true,
      partial: true,
      area: { center: BASE, radiusKm: 8 },
      ...over,
    })
    const within = app({ radius: 5, stations: partial() })
    expect(selectVisible(within).length).toBeGreaterThan(0)
    expect(selectZoneLoading(within)).toBe(false)

    const past = [
      app({ radius: 12, stations: partial() }),
      app({ radius: 5, searchPos: north(4), stations: partial() }),
      // Brands may still be missing from the list
      app({ radius: 5, brandSel: ['Avia'], stations: partial() }),
      app({ radius: 5, brandDiscounts: { Avia: 5 }, stations: partial() }),
    ]
    for (const a of past) {
      expect(selectVisible(a)).toEqual([])
      expect(selectRecommended(a)).toBeNull()
      expect(selectZoneLoading(a)).toBe(true)
    }
    expect(selectMapStations(past[0]).length).toBeGreaterThan(0)
    // Whole: the same circle is known
    expect(
      selectVisible(app({ radius: 12, stations: partial({ partial: undefined }) })).length,
    ).toBeGreaterThan(0)
    // Failed: no longer looking
    expect(selectZoneLoading(app({ radius: 12, stations: partial({ refreshing: false }) }))).toBe(false)
  })

  it('is loading while a service is asked of Portuguese stations whose services are on their way', () => {
    const lisbon = (serviceTags: AppStore['serviceTags'], data: Station[], partial = true) =>
      app({
        radius: 5,
        serviceTags,
        stations: {
          status: 'ready',
          data,
          activeSource: 'auto',
          refreshing: partial,
          partial,
          area: { center: BASE, radiusKm: 25 },
        },
      })
    const pt = (id: string, km: number, tags: Station['tags'] = []) =>
      station({ id, ...north(km), prices: { diesel: { value: 1.6 } }, tags })
    const bare = [pt('pt-1', 1), pt('pt-2', 2)]
    const washed = [pt('pt-1', 1), pt('pt-2', 2, ['carWash'])]
    for (const tag of ['carWash', 'shop', 'airPump', 'open24h'] as const) {
      expect(selectZoneLoading(lisbon({ [tag]: true }, bare))).toBe(true)
    }
    // Known with the prices, or no filter: shown at once
    expect(selectZoneLoading(lisbon({ additives: true }, bare))).toBe(false)
    expect(selectZoneLoading(lisbon({ carWash: false }, bare))).toBe(false)
    expect(selectVisible(lisbon({}, bare))).toHaveLength(2)
    // The other sources give services with the prices
    expect(selectZoneLoading(lisbon({ carWash: true }, zone))).toBe(false)
    // Read, or given up on
    expect(selectVisible(lisbon({ carWash: true }, washed, false)).map((s) => s.id)).toEqual(['pt-2'])
    expect(selectZoneLoading(lisbon({ carWash: true }, bare, false))).toBe(false)
  })

  it('applies the radius, the fuel and every selected service tag', () => {
    const base = app({ stations: { status: 'ready', data: zone, activeSource: 'demo', refreshing: false } })
    expect(selectVisible(base).map((s) => s.id)).toEqual(['near', 'mid'])
    // radius widened → the cheap far station joins
    expect(selectVisible(app({ ...base, radius: 25 })).map((s) => s.id)).toContain('far')
    // service tags compose with AND
    expect(
      selectVisible(app({ ...base, serviceTags: { open24h: true, carWash: true } })).map((s) => s.id),
    ).toEqual(['near'])
  })

  it('keeps stations whose source never publishes AdBlue, drops those that declare none', () => {
    // es/ad declare the products on sale; fr/pt never mention AdBlue, so
    // their silence is « never asked », not « not sold ». Demo ids sit outside
    // the scheme and the fixture speaks the app's own ids, so they answer.
    const mixed = [
      station({ id: 'es-1', ...north(1), prices: diesel(1.7), tags: ['adBlue'] }),
      station({ id: 'es-2', ...north(1), prices: diesel(1.7) }),
      station({ id: 'ad-1', ...north(1), prices: diesel(1.7), tags: ['adBlue'] }),
      station({ id: 'fr-1', ...north(1), prices: diesel(1.7) }),
      station({ id: 'pt-1', ...north(1), prices: diesel(1.7) }),
      station({ id: 'demo1', ...north(1), prices: diesel(1.7) }),
    ]
    const base = app({
      stations: { status: 'ready', data: mixed, activeSource: 'auto', refreshing: false },
    })
    expect(selectVisible(base).map((s) => s.id)).toHaveLength(6)
    expect(selectVisible(app({ ...base, serviceTags: { adBlue: true } })).map((s) => s.id)).toEqual([
      'es-1',
      'ad-1',
      'fr-1',
      'pt-1',
    ])
  })

  it('composes AdBlue with the other tags, which stay strict', () => {
    const data = [
      station({ id: 'es-1', ...north(1), prices: diesel(1.7), tags: ['adBlue', 'carWash'] }),
      station({ id: 'es-2', ...north(1), prices: diesel(1.7), tags: ['adBlue'] }),
      // Unknown for AdBlue, but « Car wash » is a tag every source can answer
      station({ id: 'fr-1', ...north(1), prices: diesel(1.7), tags: ['carWash'] }),
      station({ id: 'fr-2', ...north(1), prices: diesel(1.7) }),
    ]
    const base = app({
      stations: { status: 'ready', data, activeSource: 'auto', refreshing: false },
    })
    expect(
      selectVisible(app({ ...base, serviceTags: { adBlue: true, carWash: true } })).map((s) => s.id),
    ).toEqual(['es-1', 'fr-1'])
  })

  it('selectAnswerableTags gates the AdBlue chip on what is actually loaded', () => {
    const ready = (data: Station[]) =>
      app({ stations: { status: 'ready', data, activeSource: 'auto', refreshing: false } })
    const sellable = (data: Station[]) => selectAnswerableTags(ready(data)).has('adBlue')
    expect(sellable([])).toBe(false)
    expect(sellable([station({ id: 'fr-1' }), station({ id: 'pt-1' })])).toBe(false)
    expect(sellable([station({ id: 'fr-1' }), station({ id: 'es-1' })])).toBe(true)
    expect(sellable([station({ id: 'ad-1' })])).toBe(true)
    // Demo ids are outside the country scheme and the fixture does declare it
    expect(sellable([station({ id: 'su' })])).toBe(true)
  })

  it('answersTag reads the country out of the station id', () => {
    expect(answersTag(station({ id: 'es-1' }), 'adBlue')).toBe(true)
    expect(answersTag(station({ id: 'ad-1' }), 'adBlue')).toBe(true)
    expect(answersTag(station({ id: 'fr-1' }), 'adBlue')).toBe(false)
    expect(answersTag(station({ id: 'pt-1' }), 'adBlue')).toBe(false)
    expect(answersTag(station({ id: 'su' }), 'adBlue')).toBe(true)
  })

  it('filters on toilets, food and truck lanes in France, and keeps the other countries', () => {
    const data = [
      station({ id: 'fr-1', ...north(1), prices: diesel(1.7), tags: ['toilets', 'food'] }),
      station({ id: 'fr-2', ...north(1), prices: diesel(1.7), tags: ['truckLane'] }),
      station({ id: 'es-1', ...north(1), prices: diesel(1.7) }),
    ]
    const zoneOf = (serviceTags: AppStore['serviceTags'], stations: Station[]) =>
      app({ serviceTags, stations: { status: 'ready', data: stations, activeSource: 'auto', refreshing: false } })
    const ids = (tags: AppStore['serviceTags']) => selectVisible(zoneOf(tags, data)).map((s) => s.id).sort()
    expect(ids({ toilets: true })).toEqual(['es-1', 'fr-1'])
    expect(ids({ truckLane: true })).toEqual(['es-1', 'fr-2'])
    expect(ids({ food: true, truckLane: true })).toEqual(['es-1'])

    // Offered where a French station is loaded, and nowhere else
    expect(selectAnswerableTags(zoneOf({}, data)).has('toilets')).toBe(true)
    expect(selectAnswerableTags(zoneOf({}, [data[2]])).has('toilets')).toBe(false)
    expect(selectAnswerableTags(zoneOf({}, [data[2]])).has('carWash')).toBe(true)

    // The reader is told only when a station of another country stays listed
    expect(selectFrenchTagGap(zoneOf({ food: true }, data))).toBe(true)
    expect(selectFrenchTagGap(zoneOf({ food: true }, data.slice(0, 2)))).toBe(false)
    expect(selectFrenchTagGap(zoneOf({ carWash: true }, data))).toBe(false)
  })

  it('filters brands by group, brandless stations passing as the « independent » group', () => {
    const base = app({ stations: { status: 'ready', data: zone, activeSource: 'demo', refreshing: false } })
    expect(selectVisible(app({ ...base, brandSel: ['Intermarché'] })).map((s) => s.id)).toEqual(['near'])
    expect(
      selectVisible(app({ ...base, brandSel: [INDEPENDENT_BRAND_ID] })).map((s) => s.id),
    ).toEqual(['mid'])
  })

  it('counts brand groups over the fuel/service filters, ignoring only the brand selection', () => {
    const brands = [
      station({ id: 'i1', ...north(1), prices: diesel(1.7), tags: ['carWash'], brand: 'Intermarché' }),
      // Same brand, but sells no diesel → must not inflate the Intermarché row
      station({ id: 'i2', ...north(1), prices: { e85: { value: 0.9 } }, brand: 'Intermarché' }),
      // Right fuel, no « Car wash » → drops out as soon as the service is asked
      station({ id: 'i3', ...north(2), prices: diesel(1.8), brand: 'Intermarché' }),
      station({ id: 's1', ...north(2), prices: diesel(1.9), tags: ['carWash'], brand: 'Shell' }),
      // Out of the radius → counted nowhere
      station({ id: 's2', ...north(12), prices: diesel(1.6), tags: ['carWash'], brand: 'Shell' }),
      station({ id: 'x1', ...north(3), prices: diesel(1.75), tags: ['carWash'] }),
    ]
    const base = app({
      stations: { status: 'ready', data: brands, activeSource: 'demo', refreshing: false },
    })
    expect([...selectZoneBrandCounts(base).entries()].sort()).toEqual([
      ['Intermarché', 2],
      ['Shell', 1],
      [INDEPENDENT_BRAND_ID, 1],
    ])
    // A selected brand never shrinks the other rows…
    expect([...selectZoneBrandCounts(app({ ...base, brandSel: ['Shell'] })).entries()].sort()).toEqual([
      ['Intermarché', 2],
      ['Shell', 1],
      [INDEPENDENT_BRAND_ID, 1],
    ])
    // …but a service filter does, and every row stays reachable
    const washed = app({ ...base, serviceTags: { carWash: true } })
    expect([...selectZoneBrandCounts(washed).entries()].sort()).toEqual([
      ['Intermarché', 1],
      ['Shell', 1],
      [INDEPENDENT_BRAND_ID, 1],
    ])
    // A fuel nobody serves here empties the list rather than promising rows
    expect([...selectZoneBrandCounts(app({ ...base, fuel: 'e85' })).entries()]).toEqual([
      ['Intermarché', 1],
    ])
    // The count of a group always equals what selecting it yields
    for (const [group, n] of selectZoneBrandCounts(washed)) {
      expect(selectVisible(app({ ...washed, brandSel: [group] })).length).toBe(n)
    }
  })

  it('selectZoneFuels only names fuels the pumps actually serve (no SP95 fallback)', () => {
    const es = station({ id: 'es-9', ...north(1), prices: { unleaded95: { value: 1.6 } } })
    const a = app({ stations: { status: 'ready', data: [es], activeSource: 'es', refreshing: false } })
    expect(selectZoneFuels(a)).toEqual(['unleaded95'])
  })

  it('selectZoneFuels lists every fuel of the zone, in the fuel order, filters applied', () => {
    const data = [
      station({ id: 'a', ...north(1), prices: { diesel: { value: 1.7 }, e85: { value: 0.9 } }, brand: 'Shell' }),
      station({ id: 'b', ...north(2), prices: { unleaded98: { value: 1.9 } }, tags: ['carWash'] }),
      // Out of the radius — its GPL must not join the list
      station({ id: 'c', ...north(30), prices: { lpg: { value: 0.99 } } }),
    ]
    const base = app({ stations: { status: 'ready', data, activeSource: 'demo', refreshing: false } })
    expect(selectZoneFuels(base)).toEqual(['diesel', 'unleaded98', 'e85'])
    // …and the brand/service filters narrow it like any other zone selector
    expect(selectZoneFuels(app({ ...base, brandSel: ['Shell'] }))).toEqual(['diesel', 'e85'])
    expect(selectZoneFuels(app({ ...base, serviceTags: { carWash: true } }))).toEqual(['unleaded98'])
  })

  it('selectFuelOffer gives the lowest price the map would show for each fuel', () => {
    const data = [
      station({ id: 'a', ...north(1), prices: { diesel: { value: 1.75 }, unleaded95: { value: 1.6 } }, brand: 'Shell' }),
      station({ id: 'b', ...north(2), prices: { diesel: { value: 1.7 } } }),
      // Out of the circle: neither its Diesel nor its LPG counts
      station({ id: 'c', ...north(30), prices: { diesel: { value: 1.5 }, lpg: { value: 0.99 } } }),
    ]
    const base = app({ stations: { status: 'ready', data, activeSource: 'demo', refreshing: false } })
    expect(selectFuelOffer(base, 'diesel')).toEqual({ kind: 'price', price: 1.7, old: false })
    expect(selectFuelOffer(app({ ...base, brandSel: ['Shell'] }), 'diesel')).toMatchObject({ price: 1.75 })
    expect(selectFuelOffer(base, 'lpg')).toEqual({ kind: 'notSold' })
  })

  it('stationName gives the street once a name repeats in the loaded area', () => {
    const named = (id: string, address: string) => station({ id, name: 'Esso · Toulouse', city: 'Toulouse', address })
    const a = named('a', '138 Avenue de Fronton')
    const zone = (data: Station[]) => app({ stations: { status: 'ready', data, activeSource: 'demo', refreshing: false } })
    expect(stationName(zone([a]), a)).toBe('Esso · Toulouse')
    expect(stationName(zone([a, named('b', '68 ROUTE DE REVEL')]), a)).toBe('Esso · Av. de Fronton')
  })

  it('selectTripFuelOffer gives the lowest price along the trip, not around', () => {
    const at = Date.now()
    const day = (n: number) => new Date(at - n * 86_400_000).toISOString()
    const along = [
      { ...station({ id: 'x', prices: { diesel: { value: 1.8, updatedAt: day(1) } } }), kmAlong: 10, detourMin: 0 },
      { ...station({ id: 'y', prices: { diesel: { value: 1.6, updatedAt: day(1) }, e85: { value: 0.8, updatedAt: day(1) } } }), kmAlong: 90, detourMin: 2 },
      // Cheaper, but its price is twelve days old
      { ...station({ id: 'z', prices: { diesel: { value: 1.4, updatedAt: day(12) } } }), kmAlong: 120, detourMin: 0 },
    ] as unknown as AppStore['routeState']['stations']
    const around = [station({ id: 'a', ...north(1), prices: { diesel: { value: 1.3 }, lpg: { value: 0.9 } } })]
    const base = app({ hoursAt: at, stations: { status: 'ready', data: around, activeSource: 'demo', refreshing: false } })
    const trip = (stations: typeof along, corridor: 'ready' | 'loading' | 'error') =>
      app({ ...base, routeState: { ...base.routeState, stations, corridor } })
    expect(selectTripFuelOffer(trip(along, 'ready'), 'diesel')).toEqual({ kind: 'price', price: 1.6, old: false })
    expect(selectTripFuelOffer(trip(along, 'ready'), 'lpg')).toEqual({ kind: 'notSold' })
    expect(selectTripFuelOffer(trip([], 'loading'), 'diesel')).toEqual({ kind: 'loading' })
    expect(selectTripFuelOffer(trip([], 'error'), 'diesel')).toEqual({ kind: 'unknown' })
  })

  it('fuelListScope tells the circle, the trip on screen, and neither', () => {
    const { routeState } = app()
    const route = { polyline: [], distanceKm: 1, durationMin: 1 } as unknown as typeof routeState.route
    const at = (screen: AppStore['screen'], prevScreen: AppStore['prevScreen'] = 'map') =>
      fuelListScope({ screen, prevScreen, routeReady: true, routeState: { ...routeState, route } })
    // The map keeps its circle while a trip stands
    expect(at('map')).toBe('zone')
    expect(at('detail')).toBe('zone')
    expect(at('route')).toBe('trip')
    expect(at('detail', 'route')).toBe('trip')
    expect(at('routeSetup')).toBeNull()
    expect(at('favs')).toBeNull()
    expect(at('detail', 'favs')).toBeNull()
    expect(fuelListScope({ screen: 'route', prevScreen: 'map', routeReady: true, routeState: { ...routeState, route: null } })).toBeNull()
  })

  it('selectFuelOffer only says « not sold » of a fuel no station here has', () => {
    const data = [
      station({ id: 'a', ...north(1), prices: { diesel: { value: 1.7 }, e85: { value: 0.9 } }, brand: 'Shell' }),
      station({ id: 'b', ...north(2), prices: {}, outages: { e10: { since: new Date().toISOString() } } }),
    ]
    const ready = { status: 'ready', data, activeSource: 'demo', refreshing: false } as const
    const base = app({ stations: ready })
    // Out of stock, or hidden by a filter: the fuel is sold here all the same
    expect(selectFuelOffer(base, 'e10')).toEqual({ kind: 'unknown' })
    expect(selectFuelOffer(app({ ...base, brandSel: ['Avia'] }), 'e85')).toEqual({ kind: 'unknown' })
    expect(selectFuelOffer(app({ stations: { ...ready, data: [] } }), 'e85')).toEqual({ kind: 'unknown' })
    expect(selectFuelOffer(app({ stations: { ...ready, status: 'loading', data: [] } }), 'e85')).toEqual({
      kind: 'loading',
    })
  })

  it('selectFuelOffer leaves an old price out unless there is nothing fresher', () => {
    const old = new Date(Date.now() - 20 * 24 * 3600_000).toISOString()
    const now = new Date().toISOString()
    const a = station({ id: 'a', ...north(1), prices: { diesel: { value: 1.5, updatedAt: old } } })
    const b = station({ id: 'b', ...north(2), prices: { diesel: { value: 1.7, updatedAt: now } } })
    const zone = (data: Station[]) =>
      app({ stations: { status: 'ready', data, activeSource: 'demo', refreshing: false } })
    expect(selectFuelOffer(zone([a, b]), 'diesel')).toEqual({ kind: 'price', price: 1.7, old: false })
    expect(selectFuelOffer(zone([a]), 'diesel')).toEqual({ kind: 'price', price: 1.5, old: true })
  })

  it('selectZoneOutageCount counts live shortages of the selected fuel in the zone', () => {
    const recent = { since: new Date(Date.now() - 3600_000).toISOString() }
    const weeksAgo = { since: new Date(Date.now() - 40 * 24 * 3600_000).toISOString() }
    const data = [
      // Out of diesel, still selling E85: counts
      station({ id: 'fr-1', ...north(1), prices: { e85: { value: 0.9 } }, outages: { diesel: recent } }),
      // Out of everything since today: a shortage, counts
      station({ id: 'fr-2', ...north(2), outages: { diesel: recent, e10: weeksAgo } }),
      // Out of everything for weeks: dormant, not counted
      station({ id: 'fr-3', ...north(3), outages: { diesel: weeksAgo, e10: weeksAgo } }),
      // Priced diesel wins over a stale outage entry
      station({ id: 'fr-4', ...north(4), prices: { diesel: { value: 1.8 } }, outages: { diesel: recent } }),
      // Out of the radius
      station({ id: 'fr-5', ...north(30), outages: { diesel: recent } }),
      station({ id: 'fr-6', ...north(1), prices: { e10: { value: 1.9 } }, outages: { e85: recent } }),
    ]
    const base = app({ fuel: 'diesel', stations: { status: 'ready', data, activeSource: 'fr', refreshing: false } })
    expect(selectZoneOutageCount(base)).toBe(2)
    expect(selectZoneOutageCount(app({ ...base, fuel: 'e85' }))).toBe(1)
    expect(selectZoneOutageCount(app({ ...base, fuel: 'lpg' }))).toBe(0)
  })

  it('a fuel out of stock for years is not sold in the zone', () => {
    const since = (days: number) => ({ since: new Date(Date.now() - days * 24 * 3600_000).toISOString() })
    const zone = (days: number) =>
      app({
        fuel: 'e85',
        stations: {
          status: 'ready',
          data: [station({ id: 'fr-1', prices: diesel(1.8), outages: { e85: since(days) } })],
          activeSource: 'fr',
          refreshing: false,
        },
      } as Partial<AppStore>)
    expect(selectZoneOutageCount(zone(80))).toBe(1)
    expect(selectFuelOffer(zone(80), 'e85')).toEqual({ kind: 'unknown' })
    expect(selectZoneOutageCount(zone(900))).toBe(0)
    expect(selectFuelOffer(zone(900), 'e85')).toEqual({ kind: 'notSold' })
  })
})

// ── Memoization ──────────────────────────────────────────────────────────────
describe('selector memoization', () => {
  /** A store whose `stations.data` counts how many times it is walked */
  function counting(data: Station[]) {
    const counter = { passes: 0 }
    const stations = {
      status: 'ready',
      get data() {
        counter.passes++
        return data
      },
      activeSource: 'demo',
      refreshing: false,
    } as AppStore['stations']
    return { store: app({ stations }), counter }
  }

  const ZONE = [
    station({ id: 'near', ...north(1), prices: diesel(1.7), brand: 'Shell' }),
    station({ id: 'mid', ...north(3), prices: diesel(1.8) }),
    station({ id: 'off-map', ...north(30), prices: diesel(1.6) }),
  ]

  it('walks stations.data once per store identity, whatever the screen asks for', () => {
    const { store, counter } = counting(ZONE)
    // Roughly what one MapSheet + MapCanvas render pass costs
    selectVisible(store)
    selectSorted(store)
    selectRecommended(store)
    selectMapStations(store)
    selectPriceStats(store)
    selectPriceRange(store)
    selectZoneRows(store)
    selectZoneFuels(store)
    selectZoneBrandCounts(store)
    selectFocusStation(store)
    expect(counter.passes).toBe(1)
  })

  it('hands back the same array so callers can compare by reference', () => {
    const { store } = counting(ZONE)
    expect(selectVisible(store)).toBe(selectVisible(store))
    expect(selectMapStations(store)).toBe(selectMapStations(store))
    expect(selectPriceStats(store)).toBe(selectPriceStats(store))
  })

  it('recomputes for a new store object — the cache never outlives its inputs', () => {
    const { store, counter } = counting(ZONE)
    expect(selectVisible(store).map((s) => s.id)).toEqual(['near', 'mid'])
    // Same data, widened radius: a fresh store object is a fresh answer
    const wider = app({ ...store, radius: 40 })
    expect(selectVisible(wider).map((s) => s.id)).toEqual(['near', 'mid', 'off-map'])
    expect(counter.passes).toBe(2)
  })
})

// ── Ranking & recommendation ─────────────────────────────────────────────────
describe('selectByPrice / selectRecommended', () => {
  it('ranks at displayed cent precision, nearest first inside a cent', () => {
    // 1,896 and 1,904 both read « 1,90 € » — the nearest must come first
    const data = [
      station({ id: 'far-sub-cent', ...north(3.3), prices: diesel(1.896) }),
      station({ id: 'near', ...north(0.9), prices: diesel(1.904) }),
    ]
    const a = app({ stations: { status: 'ready', data, activeSource: 'demo', refreshing: false } })
    expect(selectByPrice(a).map((s) => s.id)).toEqual(['near', 'far-sub-cent'])
    expect(selectRecommended(a)?.id).toBe('near')
  })

  it('crowns the best deal, not the best sticker price, once the detour is paid', () => {
    // 1,86 € at ~15.9 km vs 1,89 € at ~11.8 km (6,5 L/100 km, 50 L):
    // effective 1,940 vs 1,950 €/L → within the 1-ct tie margin → NEAREST wins
    const data = [
      station({ id: 'far-cheap', ...north(15.9), prices: diesel(1.86) }),
      station({ id: 'near-deal', ...north(11.8), prices: diesel(1.89) }),
      station({ id: 'filler', ...north(1), prices: diesel(1.99) }),
    ]
    const a = app({ radius: 25, stations: { status: 'ready', data, activeSource: 'demo', refreshing: false } })
    // The sticker ranking still puts the cheapest first…
    expect(selectByPrice(a)[0].id).toBe('far-cheap')
    // …but the recommendation counts the fuel burnt to get there
    expect(selectRecommended(a)?.id).toBe('near-deal')
  })

  it('ranks on road distances when the reach matrix knows the stations', () => {
    // « bridge » looks closest as the crow flies (2,2 km) and is sticker-
    // cheapest, but the river makes it 12 km by road; « direct » is 3,5 km.
    // Effective: 1,85 × 50/(50 − 1,56) ≈ 1,910 vs 1,87 × 50/(50 − 0,455) ≈ 1,887
    const data = [
      station({ id: 'bridge', ...north(2.2), prices: diesel(1.85) }),
      station({ id: 'direct', ...north(3.3), prices: diesel(1.87) }),
    ]
    const stations = { status: 'ready', data, activeSource: 'demo', refreshing: false } as AppStore['stations']
    // Crow-flies fallback (no matrix): the bridge station looks like the deal
    expect(selectRecommended(app({ stations }))?.id).toBe('bridge')
    const withRoads = app({
      stations,
      roadReach: {
        bridge: { distanceKm: 12, durationMin: 15 },
        direct: { distanceKm: 3.5, durationMin: 6 },
      },
    })
    expect(selectRecommended(withRoads)?.id).toBe('direct')
    // The displayed distance is the road one, not the crow-flies estimate
    expect(selectVisible(withRoads).find((s) => s.id === 'direct')?.distKm).toBe(3.5)
  })

  it('never ranks a matrix-covered station against a raw crow-flies one', () => {
    // The matrix only covers the nearest stations: « measured » is 3 km out
    // as the crow flies and known to be 3,5 km by road, « missed » sits 24 km
    // out with no matrix row. On raw crow-flies « missed » reads ≈ 1,866 €/L,
    // within a cent of the measured station's 1,877 — but 24 km of straight
    // line is ~31 road km, and at that scale it loses (≈ 1,904 €/L).
    const data = [
      station({ id: 'measured', ...north(3), prices: diesel(1.86) }),
      station({ id: 'missed', ...north(24), prices: diesel(1.75) }),
    ]
    const a = app({
      radius: 25,
      stations: { status: 'ready', data, activeSource: 'demo', refreshing: false },
      roadReach: { measured: { distanceKm: 3.5, durationMin: 6 } },
    })
    expect(selectRecommended(a)?.id).toBe('measured')

    const missed = selectVisible(a).find((s) => s.id === 'missed')!
    // …because the uncovered station is compared on the road scale too
    expect(missed.distKm).toBeCloseTo(missed.searchKm * CROW_ROAD_FACTOR, 10)
    // The radius filter stays crow-flies: 24 km out is still inside the 25 km
    // search area even though the road estimate reads ~31 km
    expect(missed.searchKm).toBeLessThan(25)
    expect(missed.distKm).toBeGreaterThan(25)
  })

  it('still crowns the nearest station when no round trip fits the tank', () => {
    // A tiny tank on a wide zone: every effective price is Infinity — the
    // card must fall back to the nearest station, not read as an empty zone
    const data = [
      station({ id: 'far', ...north(24), prices: diesel(1.55) }),
      station({ id: 'nearest', ...north(21), prices: diesel(1.95) }),
    ]
    const a = app({
      radius: 25,
      tank: 4,
      consumption: 10,
      stations: { status: 'ready', data, activeSource: 'demo', refreshing: false },
      roadReach: {
        far: { distanceKm: 24, durationMin: 20 },
        nearest: { distanceKm: 21, durationMin: 18 },
      },
    })
    expect(selectRecommended(a)?.id).toBe('nearest')
  })
})

// ── Zone list order ──────────────────────────────────────────────────────────
describe('ranking without a known position', () => {
  // userPos is the default area then, 4 km north of the zone on screen
  const data = [
    station({ id: 'cheap-far', ...north(-4), prices: diesel(1.801) }),
    station({ id: 'cheap-center', ...north(-1), prices: diesel(1.804) }),
    station({ id: 'near-default', ...north(3.5), prices: diesel(1.81) }),
  ]
  const zone = (over: Partial<AppStore> = {}) =>
    app({
      userPos: north(4),
      searchPos: BASE,
      hasKnownPos: false,
      sort: 'recommended',
      stations: { status: 'ready', data, activeSource: 'demo', refreshing: false },
      ...over,
    })
  const ids = (a: AppStore) => selectSorted(a).map((s) => s.id)

  it('follows the displayed price, the nearest to the zone centre first on a tie', () => {
    const order = ['cheap-center', 'cheap-far', 'near-default']
    expect(ids(zone())).toEqual(order)
    expect(ids(zone({ sort: 'price' }))).toEqual(order)
    expect(selectRecommended(zone())?.id).toBe('cheap-center')
  })

  it('counts the drive as soon as the position is known', () => {
    expect(selectRecommended(zone({ hasKnownPos: true }))?.id).toBe('near-default')
  })
})

describe('selectSorted', () => {
  const data = [
    station({ id: 'far-cheap', ...north(12), prices: diesel(1.85) }),
    station({ id: 'near-deal', ...north(3.5), prices: diesel(1.87) }),
    station({ id: 'filler', ...north(1), prices: diesel(1.99) }),
  ]
  const stations = { status: 'ready', data, activeSource: 'demo', refreshing: false } as AppStore['stations']

  it('« Recommended » ranks on the effective price, not the sticker', () => {
    // 1,85 € at ~15.6 road km vs 1,87 € at ~4.6 road km (6,5 L/100 km, 50 L):
    // effective ≈ 1,928 vs 1,892 €/L — the sticker order flips
    const a = app({ radius: 25, sort: 'recommended', stations })
    expect(selectSorted(a).map((s) => s.id)).toEqual(['near-deal', 'far-cheap', 'filler'])
    // « Price » and « Distance » keep their own orders
    expect(selectSorted(app({ ...a, sort: 'price' })).map((s) => s.id)).toEqual([
      'far-cheap',
      'near-deal',
      'filler',
    ])
    expect(selectSorted(app({ ...a, sort: 'distance' })).map((s) => s.id)).toEqual([
      'filler',
      'near-deal',
      'far-cheap',
    ])
  })

  it('sinks stations beyond a full tank round trip, nearest of them first', () => {
    // Tank 4 L at 10 L/100 km: unreachable beyond 20 road km. Both stranded
    // stations have no effective price — they trail the reachable one in
    // distance order, whatever their stickers say
    const stranded = [
      station({ id: 'ok', ...north(2), prices: diesel(1.9) }),
      station({ id: 'stranded-far', ...north(30), prices: diesel(1.4) }),
      station({ id: 'stranded-near', ...north(25), prices: diesel(1.5) }),
    ]
    const a = app({
      radius: 45,
      tank: 4,
      consumption: 10,
      sort: 'recommended',
      stations: { status: 'ready', data: stranded, activeSource: 'demo', refreshing: false },
    })
    expect(selectSorted(a).map((s) => s.id)).toEqual(['ok', 'stranded-near', 'stranded-far'])
  })

  it('puts an old price after the others, and a closed station after both', () => {
    const at = Date.parse('2026-07-29T10:00:00Z')
    const aged = (value: number, days: number) => ({
      diesel: { value, updatedAt: new Date(at - days * 86_400_000).toISOString() },
    })
    const mixed = [
      station({ id: 'fr-shut', ...north(1), prices: aged(1.5, 0), hours: { auto24: false, days: { 3: { closed: true, ranges: [] } } } }),
      station({ id: 'fr-old', ...north(1), prices: aged(1.6, 20) }),
      station({ id: 'fr-dear', ...north(1), prices: aged(1.9, 0) }),
      station({ id: 'fr-fair', ...north(1), prices: aged(1.8, 0) }),
    ]
    const a = app({
      hoursAt: at,
      sort: 'recommended',
      stations: { status: 'ready', data: mixed, activeSource: 'fr', refreshing: false },
    })
    expect(selectSorted(a).map((s) => s.id)).toEqual(['fr-fair', 'fr-dear', 'fr-old', 'fr-shut'])
    // A closed station keeps its price, which « Price » is about
    expect(selectSorted(app({ ...a, sort: 'price' })).map((s) => s.id)).toEqual([
      'fr-shut',
      'fr-fair',
      'fr-dear',
      'fr-old',
    ])
  })
})

// ── Road-distance scale ──────────────────────────────────────────────────────
describe('reachFrom', () => {
  const byId = { a: { distanceKm: 2.6, durationMin: 5 } }
  const measured = { origin: { lat: 43.6047, lng: 1.4442 }, byId }

  it('keeps the measured distances through a GPS jitter', () => {
    expect(reachFrom(measured, { lat: 43.6054, lng: 1.4442 })).toBe(byId)
  })

  it('drops them once the user has left the place they start from', () => {
    expect(reachFrom(measured, { lat: 43.6247, lng: 1.4442 })).toEqual({})
  })

  it('has nothing before the first answer', () => {
    expect(reachFrom(null, measured.origin)).toEqual({})
  })
})

describe('roadReachOf', () => {
  it('measures when the matrix covered the station, estimates otherwise', () => {
    expect(roadReachOf(10, { distanceKm: 12.4, durationMin: 21 })).toEqual({
      distKm: 12.4,
      driveMin: 21,
      estimated: false,
    })
    // No matrix row → crow-flies lifted onto the road scale, never raw
    const est = roadReachOf(10)
    expect(est.distKm).toBeCloseTo(10 * CROW_ROAD_FACTOR, 10)
    expect(est.driveMin).toBe(20)
    expect(est.estimated).toBe(true)
    // A pump across the street still reads as a minute away
    expect(roadReachOf(0.1).driveMin).toBe(1)
  })

  it('gives no time for a far station nobody measured, and keeps its distance', () => {
    expect(roadReachOf(25).driveMin).toBe(49)
    expect(roadReachOf(26).driveMin).toBeNull()
    expect(roadReachOf(210).distKm).toBeCloseTo(273, 0)
    expect(roadReachOf(210, { distanceKm: 245, durationMin: 150 }).driveMin).toBe(150)
  })
})

describe('selectReachCandidates', () => {
  it('keeps the nearest stations within the search radius, nearest first', () => {
    const data = [
      station({ id: 'far', ...north(9) }),
      station({ id: 'close', ...north(1) }),
      station({ id: 'mid', ...north(4) }),
    ]
    expect(selectReachCandidates(data, BASE).map((s) => s.id)).toEqual(['close', 'mid', 'far'])
  })

  it('comes back empty when every station sits beyond the search radius', () => {
    // Searching a faraway area: nothing is "near me" — no routing call is
    // worth it, and the caller must fall back to crow-flies rather than keep
    // the previous area's measurements (they were taken from another position)
    const data = [station({ id: 'a', ...north(40) }), station({ id: 'b', ...north(120) })]
    expect(selectReachCandidates(data, BASE)).toEqual([])
    expect(selectReachCandidates([], BASE)).toEqual([])
  })

  it('caps the set at one matrix call', () => {
    const data = Array.from({ length: 80 }, (_, i) =>
      station({ id: `s${i}`, ...north(20 - i * 0.1) }),
    )
    const picked = selectReachCandidates(data, BASE)
    expect(picked).toHaveLength(60)
    // …the 60 nearest, not the first 60 of the input
    expect(picked[0].id).toBe('s79')
  })
})

// ── Out-of-reach search area: the trip starts at the search center ───────────
describe('searchOutOfReach / stationTrip', () => {
  // ~1000 km north of the user — a Toulouse user opening a Granada link
  const FAR = { lat: BASE.lat + 9, lng: BASE.lng }
  const farNorth = (km: number) => ({ lat: FAR.lat + km / 111, lng: FAR.lng })

  const remoteZone = (over: Partial<AppStore> = {}) =>
    app({
      searchPos: FAR,
      stations: {
        status: 'ready',
        data: [
          station({ id: 'near-dear', ...farNorth(1), prices: diesel(1.92) }),
          station({ id: 'far-cheap', ...farNorth(3), prices: diesel(1.6) }),
        ],
        activeSource: 'demo',
        refreshing: false,
      },
      ...over,
    })

  it('flips only beyond MAX_RADIUS_KM of the user', () => {
    expect(searchOutOfReach(app())).toBe(false)
    expect(searchOutOfReach(app({ searchPos: north(20) }))).toBe(false)
    expect(searchOutOfReach(app({ searchPos: north(30) }))).toBe(true)
  })

  it('measures distance and drive time from the search center, not from the user', () => {
    const rows = selectVisible(remoteZone())
    const near = rows.find((s) => s.id === 'near-dear')!
    expect(near.distKm).toBeCloseTo(1 * CROW_ROAD_FACTOR, 1)
    expect(near.driveMin).toBeLessThan(10)
  })

  it('recommends the best deal of the area instead of the station nearest to the user', () => {
    // Measured from the user, every round trip busts the tank: all effective
    // prices are Infinity and the tie-break crowns the station nearest to the
    // user — the dearest of the area here
    expect(selectRecommended(remoteZone())?.id).toBe('far-cheap')
    expect(selectSorted(remoteZone({ sort: 'recommended' })).map((s) => s.id)).toEqual([
      'far-cheap',
      'near-dear',
    ])
  })

  it('ignores reach entries once out of reach — they were measured from the user', () => {
    const a = remoteZone({ roadReach: { 'near-dear': { distanceKm: 1010, durationMin: 620 } } })
    expect(selectVisible(a).find((s) => s.id === 'near-dear')!.distKm).toBeCloseTo(
      1 * CROW_ROAD_FACTOR,
      1,
    )
  })

  it('loses the trip origin out of reach — and equally without a known position', () => {
    expect(selectTripOriginKnown(app())).toBe(true)
    expect(selectTripOriginKnown(app({ searchPos: north(30) }))).toBe(false)
    // Geolocation never granted, nothing persisted: userPos is only
    // DEFAULT_POS standing in — same rendering as the faraway area
    expect(selectTripOriginKnown(app({ hasKnownPos: false }))).toBe(false)
  })

  it('falls back to the default ranking when « Distance » has nothing readable to sort on', () => {
    expect(selectEffectiveSort(app({ sort: 'distance' }))).toBe('distance')
    expect(selectEffectiveSort(app({ sort: 'distance', searchPos: north(30) }))).toBe('recommended')
    expect(selectEffectiveSort(app({ sort: 'distance', hasKnownPos: false }))).toBe('recommended')
    // The other sorts read fine without an origin — they stay
    expect(selectEffectiveSort(app({ sort: 'price', hasKnownPos: false }))).toBe('price')
    const remote = remoteZone({ sort: 'distance' })
    expect(selectSorted(remote).map((s) => s.id)).toEqual(['far-cheap', 'near-dear'])
  })

  it('keeps measuring from the user while the searched area stays within reach', () => {
    const a = app({
      searchPos: north(10),
      stations: {
        status: 'ready',
        data: [station({ id: 'a', ...north(11), prices: diesel(1.8) })],
        activeSource: 'demo',
        refreshing: false,
      },
      roadReach: { a: { distanceKm: 13.2, durationMin: 14 } },
    })
    expect(selectVisible(a).find((s) => s.id === 'a')!.distKm).toBe(13.2)
    expect(stationTrip(a, a.stations.data[0])).toEqual({
      distKm: 13.2,
      driveMin: 14,
      estimated: false,
    })
  })
})

// ── Price tiers ──────────────────────────────────────────────────────────────
describe('selectPriceStats / priceTier', () => {
  const withData = (prices: number[], positions?: ReturnType<typeof north>[]) =>
    app({
      stations: {
        status: 'ready',
        data: prices.map((p, i) => station({ id: `s${i}`, ...(positions?.[i] ?? north(1)), prices: diesel(p) })),
        activeSource: 'demo',
        refreshing: false,
      },
    })

  it('widens the « good deal » tier to the low-price cluster, tints the max tier', () => {
    const a = withData([1.6, 1.61, 1.62, 1.75, 1.76, 1.77, 1.78, 1.85, 1.85])
    const stats = selectPriceStats(a)!
    expect([1.6, 1.61, 1.62].map((p) => priceTier(p, stats))).toEqual(['deal', 'deal', 'deal'])
    expect(priceTier(1.75, stats)).toBe('mid')
    expect(priceTier(1.85, stats)).toBe('high')
  })

  it('judges tiers at displayed precision: same shown cent → same tier', () => {
    // dealMax ≈ 1,9001 falls INSIDE the displayed cent: 1,896 and 1,904 both
    // read « 1,90 € » and must share the deal tier
    const a = withData([1.872, 1.896, 1.904, 2.1, 2.15])
    const stats = selectPriceStats(a)!
    expect(priceTier(1.896, stats)).toBe('deal')
    expect(priceTier(1.904, stats)).toBe('deal')
    expect(priceTier(2.15, stats)).toBe('high')
  })

  it("keeps the circle's cheapest green without repainting the wider map", () => {
    // One lone 2,05 in the circle; cheaper stations ~30 km out on the map
    const a = withData(
      [2.05, 1.8, 1.81, 1.9, 2.1],
      [north(2), north(30), north(31), north(32), north(33)],
    )
    const stats = selectPriceStats(a)!
    expect(stats.zoneDealMax).toBeCloseTo(2.06, 10)
    // In the circle the zone floor applies; outside it must not
    expect(priceTier(2.05, stats, true)).toBe('deal')
    expect(priceTier(2.05, stats, false)).toBe('mid')
    expect(priceTier(1.9, stats, false)).toBe('mid')
    expect(priceTier(2.1, stats, false)).toBe('high')
  })

  it('has no scale without a priced station', () => {
    expect(selectPriceStats(app())).toBeNull()
  })
})

// ── What the zone card says beside its price ─────────────────────────────────
describe('selectZoneTag', () => {
  // A Wednesday at noon
  const NOON = new Date(2026, 11, 23, 12).getTime()
  const zone = (stations: Station[], over: Partial<AppStore> = {}) =>
    app({
      hoursAt: NOON,
      stations: { status: 'ready', data: stations, activeSource: 'demo', refreshing: false },
      ...over,
    })
  const at = (id: string, km: number, price: number, over: Partial<Station> = {}) =>
    station({ id, ...north(km), prices: diesel(price), ...over })
  const tag = (a: AppStore, id: string) =>
    selectZoneTag(a, selectMapStations(a).find((s) => s.id === id)!)

  it('names the cheapest, at displayed precision', () => {
    const a = zone([at('a', 1, 1.896), at('b', 2, 1.904), at('c', 3, 1.95)])
    expect(tag(a, 'a')).toEqual({ kind: 'cheapest' })
    expect(tag(a, 'b')).toEqual({ kind: 'cheapest' })
  })

  it('says what a dearer one costs, and how much closer it is', () => {
    const a = zone([at('cheap', 4.4, 1.7), at('near', 1, 1.73), at('beside', 4, 1.75)])
    expect(tag(a, 'near')).toEqual({ kind: 'dearer', amount: 0.03, gain: { kind: 'closer', km: 4 } })
    // 3.4 km as the crow flies, on the scale of a road. Under one is no gain
    expect(tag(a, 'beside')).toEqual({ kind: 'dearer', amount: 0.05 })
    // Nor is a distance nobody can read
    expect(tag({ ...a, hasKnownPos: false }, 'near')).toEqual({ kind: 'dearer', amount: 0.03 })
  })

  it('names the nearest when every price is the same', () => {
    const a = zone([at('far', 3, 1.7), at('near', 1, 1.7)])
    expect(tag(a, 'near')).toEqual({ kind: 'nearest' })
    expect(tag(a, 'far')).toEqual({ kind: 'cheapest' })
    expect(tag({ ...a, hasKnownPos: false }, 'near')).toEqual({ kind: 'cheapest' })
  })

  it('never calls a station the cheapest where the law sets one price', () => {
    const max = { prices: { diesel: { value: 1.7, maximum: true as const } } }
    const lu = [at('far', 3, 0, max), at('near', 1, 0, max)]
    expect(tag(zone(lu), 'near')).toEqual({ kind: 'nearest' })
    expect(tag(zone(lu), 'far')).toBeNull()
    expect(selectAllAtMaximum(zone(lu))).toBe(true)
    // Across the border it is worth saying
    expect(selectAllAtMaximum(zone([...lu, at('fr', 2, 1.9)]))).toBe(false)
    expect(tag(zone([...lu, at('fr', 2, 1.9)]), 'far')).toEqual({ kind: 'cheapest' })
  })

  it('says nothing without a zone to compare with', () => {
    const lone = zone([at('in', 2, 1.8), at('out', 30, 1.6)])
    expect(tag(lone, 'in')).toBeNull()
    expect(tag(lone, 'out')).toBeNull()
    expect(selectZoneTag(lone, null)).toBeNull()
  })

  it('says a dearer one is open when the cheapest is not', () => {
    const shut = { hours: { auto24: false, days: { 3: { closed: true, ranges: [] } } } }
    const open = { hours: { auto24: true, days: {} } }
    const a = zone([at('cheap', 4, 1.7, shut), at('open', 1, 1.73, open), at('unknown', 1, 1.75)])
    expect(tag(a, 'open')).toEqual({ kind: 'dearer', amount: 0.03, gain: { kind: 'open' } })
    // Hours nobody published promise nothing
    expect(tag(a, 'unknown')).toMatchObject({ gain: { kind: 'closer' } })
    // Being open is no gain while another open one has the lowest price
    const tied = zone([at('shut', 2, 1.7, shut), at('far', 4.4, 1.7, open), at('open', 1, 1.73, open)])
    expect(tag(tied, 'open')).toEqual({ kind: 'dearer', amount: 0.03, gain: { kind: 'closer', km: 4 } })
  })
})

describe('loadedStationTier', () => {
  it('gives a station the color of its pin, in the area on screen or an earlier one', () => {
    const at = (id: string, km: number, price: number) =>
      station({ id, ...north(km), prices: diesel(price) })
    const a = app({
      stations: {
        status: 'ready',
        data: [at('low', 1, 1.7), at('mid', 2, 1.8), at('high', 3, 1.95)],
        others: [at('earlier-low', 40, 1.5), at('earlier-high', 41, 2.1)],
        activeSource: 'demo',
        refreshing: false,
      },
    })
    const tiers = Object.fromEntries(selectMapStations(a).map((s) => [s.id, loadedStationTier(a, s.id)]))
    expect(tiers).toEqual({
      low: 'deal',
      mid: 'mid',
      high: 'high',
      'earlier-low': 'deal',
      'earlier-high': 'high',
    })
    for (const s of selectMapStations(a)) {
      expect(tiers[s.id]).toBe(stationTier(a, s, selectPriceStats(a)))
    }
    expect(loadedStationTier(a, 'nowhere')).toBe('mid')
  })
})

describe('selectFocusStation', () => {
  const data = [
    station({ id: 'esso', ...north(1), prices: diesel(1.6), brand: 'Esso' }),
    station({ id: 'total', ...north(2), prices: diesel(1.8), brand: 'TotalEnergies' }),
    station({ id: 'lpg', ...north(3), prices: { lpg: { value: 0.9 } }, brand: 'Esso' }),
  ]
  const zone = (over: Partial<AppStore>) =>
    app({
      stations: { status: 'ready', data, activeSource: 'demo', refreshing: false },
      brandSel: ['Esso'],
      ...over,
    })
  const drawn = (a: AppStore) => selectMapStations(a).map((s) => s.id)

  it('keeps the station asked for, whatever the filters and the fuel', () => {
    expect(drawn(zone({}))).toEqual(['esso'])
    for (const id of ['total', 'lpg']) {
      const a = zone({ focusStationId: id })
      expect(selectFocusStation(a)?.id).toBe(id)
      expect(selectFocusLeftOut(a)?.id).toBe(id)
      expect(drawn(a)).toEqual(['esso', id])
      // The zone itself still follows the filters
      expect(selectVisible(a).map((s) => s.id)).toEqual(['esso'])
      expect(selectRecommended(a)?.id).toBe('esso')
    }
  })

  it('finds it among the areas painted earlier', () => {
    const a = zone({
      focusStationId: 'total',
      stations: { status: 'ready', data: [data[0]], others: [data[1]], activeSource: 'demo', refreshing: false },
    })
    expect(drawn(a)).toEqual(['esso', 'total'])
  })

  it('leaves out nothing that passes, and nothing it does not know', () => {
    expect(selectFocusLeftOut(zone({ focusStationId: 'esso' }))).toBeNull()
    expect(drawn(zone({ focusStationId: 'esso' }))).toEqual(['esso'])
    expect(selectFocusStation(zone({ focusStationId: 'gone' }))).toBeNull()
  })
})

describe('selectZoneRows', () => {
  const zone = (over: Partial<AppStore> = {}) =>
    app({
      stations: {
        status: 'ready',
        data: [
          station({ id: 'reco', ...north(1), prices: diesel(1.6) }),
          station({ id: 'b', ...north(1), prices: diesel(1.8) }),
          station({ id: 'c', ...north(1), prices: diesel(1.9) }),
        ],
        activeSource: 'demo',
        refreshing: false,
      },
      ...over,
    })
  const ids = (a: AppStore) => selectZoneRows(a).map((s) => s.id)

  it('leaves out the station the card shows', () => {
    expect(ids(zone())).toEqual(['b', 'c'])
    expect(ids(zone({ focusStationId: 'reco' }))).toEqual(['b', 'c'])
  })

  it('starts with it once another one is selected, whatever the sort', () => {
    expect(ids(zone({ focusStationId: 'c', sort: 'distance' }))[0]).toBe('reco')
    expect(ids(zone({ focusStationId: 'c' }))).toEqual(['reco', 'b', 'c'])
  })

  it('leaves no list under a lone station', () => {
    const a = zone()
    expect(selectZoneHasList(a)).toBe(true)
    expect(
      selectZoneHasList(app({ stations: { ...a.stations, data: a.stations.data.slice(0, 1) } })),
    ).toBe(false)
  })
})

// ── Favorites sorting────────────────────────────────────────────────────────
describe('sortFavoriteRows', () => {
  const cfg = { consumption: 6.5, tank: 50 }
  const rows = [
    { id: 'far-cheap', price: 1.65, distKm: 7.4 }, // effective ≈ 1,682
    { id: 'near', price: 1.67, distKm: 0.9 }, // effective ≈ 1,674
    { id: 'unloaded', price: null, distKm: 2 },
  ]

  it('« Recommended » counts the detour, « Price » keeps the sticker order', () => {
    expect(sortFavoriteRows(rows, 'recommended', cfg).map((r) => r.id)).toEqual([
      'near',
      'far-cheap',
      'unloaded',
    ])
    expect(sortFavoriteRows(rows, 'price', cfg).map((r) => r.id)).toEqual([
      'far-cheap',
      'near',
      'unloaded',
    ])
    expect(sortFavoriteRows(rows, 'distance', cfg).map((r) => r.id)).toEqual([
      'near',
      'unloaded',
      'far-cheap',
    ])
  })

  it('puts an old price after the others, a closed station after both, no price last', () => {
    const mixed = [
      { id: 'unloaded', price: null, distKm: 1 },
      { id: 'shut', price: 1.5, distKm: 1, closed: true },
      { id: 'old', price: 1.6, distKm: 1, old: true },
      { id: 'dear', price: 1.9, distKm: 1 },
      { id: 'fair', price: 1.8, distKm: 1 },
    ]
    const order = (sort: 'recommended' | 'price' | 'distance') =>
      sortFavoriteRows(mixed, sort, cfg).map((r) => r.id)
    expect(order('recommended')).toEqual(['fair', 'dear', 'old', 'shut', 'unloaded'])
    expect(order('price')).toEqual(['shut', 'fair', 'dear', 'old', 'unloaded'])
    // The place of a station has nothing to do with its hours or its price
    expect(order('distance')).toEqual(mixed.map((r) => r.id))
  })

  it('never sends the user past what the tank round trip can cover', () => {
    // The linear detour model used to crown 1,53 € at 157 km over 2,20 € at
    // 3,7 km, and to rank stations hundreds of km out on a finite « effective
    // price » as if the tank could make the trip. Burning part of the tank
    // you came to buy is what the price must carry: 1,53 × 50/(50 − 20,4)
    // ≈ 2,58 €/L loses to 2,20 €/L next door, and a round trip past the
    // tank's range has no effective price at all — those rows sink together,
    // closest first.
    const stranded = [
      { id: 'far-cheap', price: 1.53, distKm: 156.8 },
      { id: 'next-door', price: 2.2, distKm: 3.7 },
      { id: 'in-town', price: 2.3, distKm: 9.3 },
      { id: 'out-of-range', price: 1.6, distKm: 670.5 },
      { id: 'other-region', price: 2.27, distKm: 445.8 },
      { id: 'abroad', price: 2.09, distKm: 1216.7 },
    ]
    expect(sortFavoriteRows(stranded, 'recommended', cfg).map((r) => r.id)).toEqual([
      'next-door',
      'in-town',
      'far-cheap',
      'other-region',
      'out-of-range',
      'abroad',
    ])
  })

  it('priceless rows sink to the bottom, closest first', () => {
    const blind = [
      { id: 'b', price: null, distKm: 9 },
      { id: 'a', price: null, distKm: 3 },
    ]
    expect(sortFavoriteRows(blind, 'price', cfg).map((r) => r.id)).toEqual(['a', 'b'])
    expect(sortFavoriteRows(blind, 'recommended', cfg).map((r) => r.id)).toEqual(['a', 'b'])
  })

  it('leaves distance out of every order while the position is unknown', () => {
    // The distances start from the fallback area, not from the user: the
    // near-but-dearer row no longer beats the sticker-cheapest one, and
    // « Distance » is the default ranking under another name.
    expect(effectiveFavSort('distance', false)).toBe('recommended')
    expect(effectiveFavSort('distance', true)).toBe('distance')
    expect(effectiveFavSort('price', false)).toBe('price')
    for (const sort of ['recommended', 'price', 'distance'] as const) {
      expect(sortFavoriteRows(rows, sort, cfg, false).map((r) => r.id)).toEqual([
        'far-cheap',
        'near',
        'unloaded',
      ])
    }
    // Not even as a tie-break: equal prices and priceless rows keep the
    // order the favorites were given in
    const tied = [
      { id: 'b', price: 1.7, distKm: 9 },
      { id: 'a', price: 1.7, distKm: 3 },
      { id: 'd', price: null, distKm: 8 },
      { id: 'c', price: null, distKm: 1 },
    ]
    expect(sortFavoriteRows(tied, 'recommended', cfg, false).map((r) => r.id)).toEqual([
      'b',
      'a',
      'd',
      'c',
    ])
  })
})

// ── Route analysis ───────────────────────────────────────────────────────────
// Corridor stations carry REAL coordinates AND their projection: the app
// measures kmAlong/offRouteKm once when the route loads (projectCorridor), and
// the plan pipeline reads those fields rather than projecting again.
const ROUTE_KM = 260
const routeLine = () => Array.from({ length: 53 }, (_, i) => north((ROUTE_KM / 52) * i))

const corridorStation = (
  id: string,
  price: number,
  kmAlong: number,
  offKm = 0,
): RouteStation => ({
  ...station({ id, prices: diesel(price) }),
  lat: BASE.lat + kmAlong / 111,
  lng: BASE.lng + offKm / (111 * Math.cos((BASE.lat * Math.PI) / 180)),
  kmAlong,
  offRouteKm: offKm,
  detourMin: Math.round(offKm * 4),
})

// Positions sit on polyline vertices (5 km grid) so the projection is exact
const CORRIDOR: RouteStation[] = [
  corridorStation('on-route-pricey', 1.84, 55, 0),
  corridorStation('balanced', 1.55, 85, 0.5),
  corridorStation('cheapest-far-detour', 1.52, 120, 8),
  corridorStation('max', 1.9, 150, 0),
]

const ROUTE: Route = { distanceKm: ROUTE_KM, durationMin: 156, polyline: routeLine() }
const ENDS = { from: 'Lyon', to: 'Nantes' }
const TRIP: RouteTrip = {
  from: BASE,
  to: north(ROUTE_KM),
  source: 'demo',
  avoidMotorway: false,
  avoidToll: false,
  vehicle: 'car',
}

/** A finished computation: geometry committed, then the corridor stops. */
const readyState = (stations: RouteStation[] = CORRIDOR): RouteState =>
  commitCorridor(commitGeometry(beginGeometry(initialRouteState, 'k'), 'k', ROUTE, ENDS, TRIP), 'k', stations)

const routeApp = (over: Partial<AppStore> = {}) =>
  app({
    routeState: readyState(),
    fromPoint: BASE,
    toPoint: north(ROUTE_KM),
    ...over,
  })

describe('selectRangeLimitKm', () => {
  it('derives the range from tank × level ÷ consumption, less a ~20 % reserve', () => {
    expect(selectRangeLimitKm(app())).toBe(430)
    expect(selectRangeLimitKm(app({ startTankPct: 10 }))).toBe(60)
  })
})

describe('routeDeparturePoint', () => {
  const first = { lat: 43.6047, lng: 1.4442 }
  const now = { lat: 45.764, lng: 4.8357 }

  it('resolves « My position » to the current fix, not the point a previous trip stored', () => {
    expect(
      routeDeparturePoint(
        app({ fromIsCurrentPosition: true, fromPoint: first, hasKnownPos: true, userPos: now }),
      ),
    ).toEqual(now)
  })

  it('has no departure under the flag without a fix', () => {
    expect(
      routeDeparturePoint(
        app({ fromIsCurrentPosition: true, fromPoint: first, hasKnownPos: false, userPos: now }),
      ),
    ).toBeNull()
  })

  it('keeps a named departure on its own point', () => {
    expect(
      routeDeparturePoint(
        app({ fromIsCurrentPosition: false, fromPoint: first, hasKnownPos: true, userPos: now }),
      ),
    ).toEqual(first)
    expect(
      routeDeparturePoint(
        app({ fromIsCurrentPosition: false, fromPoint: null, hasKnownPos: true, userPos: now }),
      ),
    ).toBeNull()
  })
})

describe('routeFromLabel', () => {
  const current = (over: Partial<AppStore> = {}) =>
    routeFromLabel(app({ fromIsCurrentPosition: true, fromText: '', ...over }))

  it('shows a departure the user named, as they named it', () => {
    expect(routeFromLabel(app({ fromIsCurrentPosition: false, fromText: 'Albi' }))).toBe('Albi')
  })

  it('says « my position » only where the user has actually been located', () => {
    expect(current()).toBe(m.route_from_current_position())
    // No fix: `userPos` is the area the app fell back to, so there is no
    // « my position » to depart from — the departure reads as unset.
    expect(current({ hasKnownPos: false })).toBe('')
  })
})

describe('routeToLabel', () => {
  it('shows a destination the user named, as they named it', () => {
    expect(routeToLabel(app({ toIsCurrentPosition: false, toText: 'Albi' }))).toBe('Albi')
  })

  it('names a current-position arrival whatever the fix does afterwards', () => {
    // The arrival froze its point when it was picked, so unlike the departure
    // it does not stop being a place if the position goes unknown
    const at = (over: Partial<AppStore> = {}) =>
      routeToLabel(app({ toIsCurrentPosition: true, toText: '', ...over }))
    expect(at()).toBe(m.route_from_current_position())
    expect(at({ hasKnownPos: false })).toBe(m.route_from_current_position())
  })
})

describe('selectDepartureMissing', () => {
  const missing = (over: Partial<AppStore> = {}) =>
    selectDepartureMissing(
      app({ fromIsCurrentPosition: true, hasKnownPos: false, geoStatus: 'denied', positionGivenUp: false, ...over }),
    )

  it('is a departure from a position nobody will give', () => {
    expect(missing()).toBe(true)
    expect(missing({ geoStatus: 'failed' })).toBe(true)
    expect(missing({ hasKnownPos: true })).toBe(false)
    expect(missing({ fromIsCurrentPosition: false })).toBe(false)
  })

  it('waits for the answer to the question of the browser, once', () => {
    expect(missing({ geoStatus: 'pending' })).toBe(false)
    expect(missing({ geoStatus: 'pending', positionGivenUp: true })).toBe(true)
  })
})

describe('selectCanPickCurrentPosition', () => {
  const offer = (over: Partial<AppStore> = {}) =>
    selectCanPickCurrentPosition(
      app({ fromIsCurrentPosition: false, toIsCurrentPosition: false, ...over }),
    )

  it('offers the user their own position as a place to pick', () => {
    expect(offer()).toBe(true)
  })

  it('offers nothing without a position to offer', () => {
    expect(offer({ hasKnownPos: false })).toBe(false)
  })

  it('withdraws the offer once either end is already it — here to here is not a trip', () => {
    expect(offer({ fromIsCurrentPosition: true })).toBe(false)
    expect(offer({ toIsCurrentPosition: true })).toBe(false)
  })
})

describe('selectSearchedPlace', () => {
  const LYON = { lat: 45.764, lng: 4.8357 }
  const pinned = { point: LYON, label: 'Lyon' }
  const at = (over: Partial<AppStore> = {}) =>
    selectSearchedPlace(
      app({ searchPin: pinned, searchLabel: 'Lyon', searchPos: LYON, ...over }),
    )

  it('names the searched place while the zone sits on it', () => {
    expect(at()).toEqual(pinned)
  })

  it('is gone once a pan takes the zone off the place — the pin stays, the offer does not', () => {
    expect(at({ searchLabel: null, searchPos: { lat: 45.7, lng: 4.9 } })).toBeNull()
  })

  it('ignores a named area that is not a search pick (a favorite, a station shown on the map)', () => {
    expect(at({ searchPin: null })).toBeNull()
    expect(at({ searchLabel: 'Total Lyon Sud' })).toBeNull()
  })
})

describe('selectRouteAnalysis at the geometry stage', () => {
  // The corridor stage has not answered yet: the timeline still has to render
  // the trip, so the analysis must describe it without a single station — and
  // without inventing a plan over stations that were never fetched.
  const geometryOnly = commitGeometry(beginGeometry(initialRouteState, 'k'), 'k', ROUTE, ENDS, TRIP)

  it('describes the trip before any station is known, with no plan yet', () => {
    const a = selectRouteAnalysis(app({ routeState: geometryOnly }))
    expect(a.plan).toBeNull()
    expect(a.planStops).toEqual([])
    expect(a.alternatives).toEqual([])
    expect(a.arrival).toBeNull()
    // 430 km flat, shrunk by the 100 km/h route's consumption factor
    expect(a.limitKm).toBe(410)
  })

  it('is unchanged by the provisional flag', () => {
    const stale = selectRouteAnalysis(app({ routeState: { ...readyState(), provisional: true } }))
    const fresh = selectRouteAnalysis(routeApp())
    expect({ ...stale, arrival: null }).toEqual({ ...fresh, arrival: null })
  })
})

describe('a trip with a ferry', () => {
  // Marseille to Ajaccio, as OSRM gives it: 350 km on the road, 239 at sea
  const FERRY = { fromKm: 202, toKm: 441, durationMin: 450 }
  const ISLAND: Route = {
    distanceKm: 589,
    durationMin: 744,
    polyline: Array.from({ length: 590 }, (_, km) => north(km)),
    crossings: [FERRY],
  }
  const stations = [40, 120, 202, 441, 470, 540].map((km, i) => corridorStation(`s${km}`, 1.7 + i / 100, km))
  const island = (over: Partial<AppStore> = {}, route = ISLAND) =>
    selectRouteAnalysis(
      app({
        routeState: commitCorridor(
          commitGeometry(beginGeometry(initialRouteState, 'k'), 'k', route, ENDS, TRIP),
          'k',
          stations,
        ),
        fromPoint: BASE,
        toPoint: north(589),
        tank: 50,
        consumption: 7,
        startTankPct: 50,
        arrivalTankPct: 10,
        ...over,
      }),
    )

  it('burns no fuel at sea, and keeps its hours', () => {
    const a = island()
    expect(a.planStops).toHaveLength(1)
    const [{ stop }] = a.planStops
    const used = 25 + stop.purchasedLitres - a.destinationFuelLitres!
    expect(used).toBeGreaterThan(23)
    expect(used).toBeLessThan(26) // 350 km at 7 L, where 589 would take 41
    expect(a.plan!.totalDurationMin).toBeGreaterThan(744)
    // Full enough, it needs no stop
    expect(island({ startTankPct: 80 }).plan?.status).toBe('direct')
  })

  it('places the limit of the range on the road, and says the range that is driven', () => {
    const a = island()
    expect(a.rangeKm).toBeGreaterThan(202)
    expect(a.limitKm).toBe(a.rangeKm + 239)
    for (const startTankPct of [30, 40, 45, 50, 55]) {
      const { limitKm } = island({ startTankPct })
      expect(limitKm > 202 && limitKm < 441).toBe(false)
    }
  })

  it('makes Cádiz to Las Palmas, three ferries, on half a tank', () => {
    const a = island({}, {
      ...ISLAND,
      distanceKm: 1381,
      durationMin: 1932,
      polyline: Array.from({ length: 1382 }, (_, km) => north(km)),
      crossings: [
        { fromKm: 3, toKm: 1093, durationMin: 1601 },
        { fromKm: 1137, toKm: 1151, durationMin: 34 },
        { fromKm: 1277, toKm: 1381, durationMin: 123 },
      ],
    })
    expect(a.plan?.status).toBe('direct')
    expect(a.destinationFuelLitres).toBeCloseTo(25 - 173 * 0.07, 0)
    expect(a.showLimit).toBe(false)
  })

  it('does not take the sea for a country without prices', () => {
    const ends = selectRouteAnalysis(
      app({
        routeState: commitCorridor(
          commitGeometry(
            beginGeometry(initialRouteState, 'k'),
            'k',
            { ...ISLAND, distanceKm: 446, durationMin: 600 },
            ENDS,
            TRIP,
          ),
          'k',
          stations.slice(0, 3),
        ),
      }),
    )
    expect(ends.priceEdges).toEqual({ fromKm: null, toKm: null })
  })

  it('times the stations past it after the hours at sea', () => {
    const a = island({ plannedStops: { s470: true } })
    const stop = a.planStops.find((s) => s.station.id === 's470')!.stop
    expect(stop.arrivalAtMinute).toBeGreaterThan(450 + 180)
  })
})

describe('a full tank before a border', () => {
  // Andorra to Toulouse: 185 km, half a tank of 50 L
  const ANDORRA: Route = {
    distanceKm: 185,
    durationMin: 160,
    polyline: Array.from({ length: 186 }, (_, km) => north(km)),
  }
  const cheap = corridorStation('ad', 1.46, 4)
  const arrival = [corridorStation('fr-near', 1.84, 170), corridorStation('fr-dear', 1.95, 178)]
  const trip = (stations: RouteStation[], over: Partial<AppStore> = {}, route = ANDORRA) =>
    selectRouteAnalysis(
      app({
        routeState: commitCorridor(
          commitGeometry(beginGeometry(initialRouteState, 'k'), 'k', route, ENDS, TRIP),
          'k',
          stations,
        ),
        fromPoint: BASE,
        toPoint: north(route.distanceKm),
        tank: 50,
        consumption: 6.5,
        startTankPct: 50,
        arrivalTankPct: 10,
        ...over,
      }),
    )

  it('is told of a trip that needs no stop, at the station that saves the most', () => {
    const a = trip([cheap, corridorStation('ad-2', 1.6, 6), ...arrival])
    expect(a.plan?.status).toBe('direct')
    expect(a.fullTankTip?.station.id).toBe('ad')
    // 25 L and what the 4 km burnt, 38 c apart
    expect(a.fullTankTip?.savingCents).toBeGreaterThanOrEqual(950)
    expect(a.fullTankTip?.savingCents).toBeLessThan(980)
  })

  it('stays with the stop once it is added, with what the tank takes there', () => {
    const a = trip([cheap, ...arrival], { plannedStops: { ad: true } })
    expect(a.fullTankTip).toBeNull()
    const [view] = a.planStops
    expect(view.stop.purchasedLitres).toBe(0)
    expect(view.fill.litres).toBeCloseTo(25.3, 0)
    expect(view.fill.costCents).toBeCloseTo(view.fill.litres * 146, -1)
    expect(view.fullTankSavingCents).toBeGreaterThanOrEqual(950)
  })

  it('counts what is left to fill after what the plan buys', () => {
    const a = trip([cheap, ...arrival], { startTankPct: 15 })
    const [view] = a.planStops
    expect(view.station.id).toBe('ad')
    expect(view.stop.purchasedLitres).toBeGreaterThan(0)
    expect(view.fill.litres).toBeCloseTo(50 - view.stop.departureFuelLitres, 5)
  })

  it('is told of the last stop only: a fuller tank before it arrives no fuller', () => {
    const long = { ...ANDORRA, distanceKm: 690, durationMin: 500, polyline: Array.from({ length: 691 }, (_, km) => north(km)) }
    const first = corridorStation('first', 1.45, 40)
    const next = corridorStation('next', 1.42, 455)
    const a = trip([first, next, corridorStation('fr', 1.84, 675)], { startTankPct: 15 }, long)
    expect(a.planStops.map((v) => v.station.id)).toEqual(['first', 'next'])
    // Room and a price gap at both
    for (const v of a.planStops) expect(v.fill.litres).toBeGreaterThan(5)
    expect(a.planStops[0].fullTankSavingCents).toBeNull()
    expect(a.planStops[1].fullTankSavingCents).toBeGreaterThanOrEqual(500)
  })

  it('says nothing the other way, nor for a small gap', () => {
    const back = trip([corridorStation('fr', 1.84, 10), corridorStation('ad', 1.46, 181)])
    expect(back.fullTankTip).toBeNull()
    expect(trip([corridorStation('lu', 1.72, 4), corridorStation('fr', 1.8, 170)]).fullTankTip).toBeNull()
  })

  it('compares with nothing but a price near the arrival, that of no station held back', () => {
    // The last price is 40 km before the arrival
    expect(trip([cheap, corridorStation('fr', 1.84, 145)]).fullTankTip).toBeNull()
    // The cheap one near the arrival is outdated: the other one is compared
    const old = corridorStation('old', 1.45, 175)
    old.prices = { diesel: { value: 1.45, updatedAt: '2020-01-01T00:00:00Z' } }
    expect(trip([cheap, old, ...arrival]).fullTankTip?.station.id).toBe('ad')
    expect(trip([cheap, old]).fullTankTip).toBeNull()
  })

  it('promises no saving on a price published days ago, at the station or near the arrival', () => {
    const aged = (id: string, price: number, km: number) => ({
      ...corridorStation(id, price, km),
      prices: { diesel: { value: price, updatedAt: new Date(Date.now() - 10 * 86_400_000).toISOString() } },
    })
    const agedCheap = aged('ad', 1.46, 4)
    expect(trip([agedCheap, ...arrival]).fullTankTip).toBeNull()
    expect(trip([agedCheap, corridorStation('ad-2', 1.5, 6), ...arrival]).fullTankTip?.station.id).toBe('ad-2')
    expect(trip([cheap, aged('fr-old', 1.84, 170)]).fullTankTip).toBeNull()
    const [view] = trip([agedCheap, ...arrival], { plannedStops: { ad: true } }).planStops
    expect(view.station.id).toBe('ad')
    expect(view.fullTankSavingCents).toBeNull()
  })
})

describe('a trip in a country without prices', () => {
  const long = (km: number): Route => ({ ...ROUTE, distanceKm: km, durationMin: km / 1.5 })
  /** Stations at these km of a road of `km`, with 50 L and 6 L/100 km */
  const tripApp = (km: number, stations: RouteStation[], over: Partial<AppStore> = {}, missing?: ['it']) => {
    const state = commitCorridor(
      commitGeometry(beginGeometry(initialRouteState, 'k'), 'k', long(km), ENDS, TRIP),
      'k',
      stations,
    )
    return app({
      routeState: missing ? { ...state, corridorMissing: missing as never } : state,
      fromPoint: BASE,
      toPoint: north(ROUTE_KM),
      tank: 50,
      consumption: 6,
      startTankPct: 50,
      arrivalTankPct: 10,
      ...over,
    })
  }
  const trip = (...args: Parameters<typeof tripApp>) => selectRouteAnalysis(tripApp(...args))
  const near = [corridorStation('a', 1.7, 5, 0), corridorStation('b', 1.65, 25, 0)]

  it('says aloud what the screen says when the tank to keep is the trouble', () => {
    const a = tripApp(640, near, { startTankPct: 50, arrivalTankPct: 30 })
    const analysis = selectRouteAnalysis(a)
    expect(analysis.plan?.diagnostics?.arrivalFloorUnmet).toBe(true)
    expect(stageSentence(a.routeState, analysis, 30, a.fuel)).toBe(m.ribbon_infeasible_arrival_title({ percent: 30 }))
  })

  it('says where the prices end, and plans the trip as usual when it is possible', () => {
    const munich = trip(360, near)
    expect(munich.priceEdges).toEqual({ fromKm: null, toKm: 25 })
    expect(munich.plan?.status).not.toBe('infeasible')
    expect(munich.plan?.nextFillKm).toBeUndefined()
    expect(munich.arrival).not.toBeNull()
  })

  it('plans a longer one up to the last station, left with a full tank or nearly', () => {
    const naples = trip(860, near)
    expect(naples.plan?.status).toBe('planned')
    expect(naples.planStops).toHaveLength(1)
    expect(naples.planStops[0].stop.departureFuelLitres).toBeGreaterThanOrEqual(45)
    expect(naples.plan?.nextFillKm).toBeGreaterThan(400)
    expect(naples.plan?.nextFillKm).toBeLessThan(860)
    expect(naples.tripStops).toHaveLength(1)
    // Nothing is known past the border: neither the time nor what is left
    expect(naples.arrival).toBeNull()
    expect(naples.destinationFuelLitres).toBeNull()
  })

  it('makes the last station pay its own detour', () => {
    // The farther one is four times as far off the road, and no cheaper
    const ends = [corridorStation('onTheWay', 1.7, 213, 2), corridorStation('aside', 1.7, 218, 8)]
    for (const routeMode of ['price', 'balanced', 'detour'] as const) {
      const a = trip(1050, ends, { routeMode, startTankPct: 60 })
      expect(a.priceEdges.toKm).toBe(218)
      expect(a.planStops.map((v) => v.station.id), routeMode).toEqual(['onTheWay'])
      expect(a.plan?.nextFillKm).toBeGreaterThan(800)
      expect(a.plan?.nextFillKm).toBeLessThan(1050)
    }
  })

  it('compares the last stations exactly when the trip starts slower than it goes on', () => {
    const ends = [corridorStation('dearer', 1.7, 213, 1), corridorStation('cheaper', 1.69, 218, 1)]
    const base = tripApp(1050, ends, { routeMode: 'balanced', startTankPct: 60 })
    expect(selectPlanCandidates(base).map((c) => c.station.id)).toEqual(['dearer', 'cheaper'])
    // 700 min in all, 160 of them for the first 218 km: the 832 km left take
    // 540, where the average speed says 555. Half a minute more of detour.
    const minutes = [
      [0, 160, 163.2, 700],
      [160, 0, 9, 546],
      [163.2, 9, 0, 543.2],
      [700, 546, 543.2, 0],
    ]
    const kms = [0, 213, 218, 1050]
    const cells = minutes.map((row, i) =>
      row.map((durationMin, j) => ({ distanceKm: Math.abs(kms[j] - kms[i]), durationMin })),
    )
    const { source, from, to, ...options } = TRIP
    const key = travelMatrixKey(source, from, to, ['dearer', 'cheaper'], options)
    const a = selectRouteAnalysis({
      ...base,
      routeState: commitMatrix(beginMatrix(base.routeState, key), key, cells),
    })
    expect(a.quality).toBe('routed')
    expect(a.planStops.map((v) => v.station.id)).toEqual(['cheaper'])
  })

  it('stays silent when the last station is near the arrival', () => {
    expect(trip(80, near).priceEdges).toEqual({ fromKm: null, toKm: null })
  })

  it('blames no border when a country did not answer', () => {
    const a = trip(860, near, {}, ['it'])
    expect(a.priceEdges).toEqual({ fromKm: null, toKm: null })
    expect(a.plan?.status).toBe('infeasible')
  })

  it('counts the stations of every fuel: a rare one is no border', () => {
    const others = [100, 160, 220, 280, 340].map((km) => {
      const s = corridorStation(`km${km}`, 1.7, km, 0)
      return { ...s, prices: { e10: s.prices.diesel } }
    })
    const a = trip(400, [...near, ...others])
    expect(a.priceEdges).toEqual({ fromKm: null, toKm: null })
  })

  describe('with a fuel sold on a part of the road only', () => {
    /** The first 209 km of a road of 667 sell it, all of it sells SP95 */
    const rare = (fuel: 'e85' | 'lpg', kms: number[]) => [
      ...kms.map((km) => {
        const s = corridorStation(`${fuel}${km}`, 0.8, km, 0)
        return { ...s, prices: { [fuel]: s.prices.diesel } }
      }),
      ...Array.from({ length: 13 }, (_, i) => {
        const s = corridorStation(`sp${i}`, 1.6, 50 * (i + 1), 0)
        return { ...s, prices: { unleaded95: s.prices.diesel, diesel: s.prices.diesel } }
      }),
    ]
    const told = (over: Partial<AppStore>, kms: number[]) => {
      const a = tripApp(667, rare(over.fuel as 'e85', kms), { consumption: 9, ...over })
      const analysis = selectRouteAnalysis(a)
      return { analysis, stage: stageSentence(a.routeState, analysis, 10, a.fuel), end: pricesEndLabel(analysis) }
    }

    it('fills up at its last pump, and goes on with SP95 for E85', () => {
      const { analysis, stage, end } = told({ fuel: 'e85' }, [90, 209])
      expect(analysis.plan?.status).toBe('planned')
      expect(analysis.planStops[analysis.planStops.length - 1]?.station.id).toBe('e85209')
      expect(analysis.priceEdges).toEqual({ fromKm: null, toKm: 209, toFuel: 'e85' })
      const next = analysis.plan!.nextFillKm!
      expect(next).toBeGreaterThan(500)
      expect(next).toBeLessThan(667)
      const words = { fuel: m.fuel_e85(), petrol: m.fuel_unleaded95(), km: 209, next }
      expect(end).toBe(m.ribbon_fuel_to_petrol(words))
      expect(stage).toBe(
        m.ribbon_stage_plan_stops_fuel_petrol({ ...words, count: analysis.planStops.length }),
      )
      expect(analysis.arrival).toBeNull()
    })

    it('names no other fuel for LPG', () => {
      const { analysis, end } = told({ fuel: 'lpg' }, [90, 209])
      expect(analysis.plan?.status).toBe('planned')
      expect(end).toBe(
        m.ribbon_fuel_to_next_fill({ fuel: m.fuel_lpg(), km: 209, next: analysis.plan!.nextFillKm! }),
      )
    })

    it('says where its first pump is when it is out of reach', () => {
      const { analysis, stage } = told({ fuel: 'e85' }, [527, 600])
      expect(analysis.plan?.status).toBe('infeasible')
      expect(analysis.priceEdges).toEqual({ fromKm: 527, toKm: null, fromFuel: 'e85' })
      expect(stage).toBe(m.ribbon_fuel_from({ fuel: m.fuel_e85(), km: 527 }))
    })

    it('says the tank to leave with when its last pump is well before the arrival too', () => {
      const pumps = Array.from({ length: 14 }, (_, i) => 165 + i * 78)
      const road = [...rare('e85', pumps), corridorStation('sp-far', 1.6, 1700, 0)]
      const at = (startTankPct: number) =>
        selectRouteAnalysis(tripApp(1750, road, { fuel: 'e85', consumption: 8, startTankPct }))
      const a = at(20)
      expect(a.plan?.diagnostics?.noStationInRange).toBe(true)
      const pct = a.leaveWithPct!
      expect(at(pct).plan?.status).toBe('planned')
      expect(at(pct).plan?.nextFillKm).toBeGreaterThan(1179)
      expect(at(pct - 5).plan?.status).toBe('infeasible')
    })

    it('leaves a gap in the middle, a possible trip and a common fuel as they are', () => {
      const gap = told({ fuel: 'e85' }, [20, 640])
      expect(gap.analysis.plan?.status).toBe('infeasible')
      expect(gap.stage).toBe(m.ribbon_infeasible_title())
      const possible = told({ fuel: 'e85', consumption: 4, startTankPct: 100 }, [90, 209])
      expect(possible.analysis.plan?.nextFillKm).toBeUndefined()
      expect(possible.end).toBeNull()
      const diesel = selectRouteAnalysis(tripApp(667, rare('e85', [90, 209]), { consumption: 9 }))
      expect(diesel.plan?.status).toBe('planned')
      expect(diesel.priceEdges).toEqual({ fromKm: null, toKm: null })
    })

    it('comes before the border when it ends well before it, and only then', () => {
      const until = (km: number) =>
        selectRouteAnalysis(
          tripApp(1100, rare('e85', [90, 209]).filter((s) => s.kmAlong <= km), { fuel: 'e85', consumption: 9 }),
        ).priceEdges
      expect(until(450)).toEqual({ fromKm: null, toKm: 209, toFuel: 'e85' })
      expect(until(250)).toEqual({ fromKm: null, toKm: 250 })
    })
  })

  it('says where the prices begin when the trip leaves from abroad', () => {
    const a = trip(860, [corridorStation('home', 1.7, 840, 0)])
    expect(a.priceEdges).toEqual({ fromKm: 840, toKm: null })
    expect(a.plan?.status).toBe('infeasible')
    expect(a.plan?.diagnostics?.noStationInRange).toBe(true)
  })

  it('keeps the plain failure when even the last station is out of reach', () => {
    const a = trip(860, [corridorStation('far', 1.7, 300, 0)], { startTankPct: 5 })
    expect(a.plan?.status).toBe('infeasible')
  })

  it('makes no stop when the tank leaves the last station full enough, and still says where the next fill is', () => {
    const a = trip(1100, near, { startTankPct: 100 })
    expect(a.plan?.status).toBe('direct')
    expect(a.plan?.nextFillKm).toBeGreaterThan(400)
    expect(a.tripStops).toEqual([])
    expect(a.arrival).toBeNull()
  })
})

describe('tripName', () => {
  it('tells apart the stations of a trip that share a name by their street', () => {
    const twins = CORRIDOR.map((s, i) => ({
      ...s,
      name: i < 2 ? 'Eni · Strasbourg' : `Eni · ${s.id}`,
      city: 'Strasbourg',
      address: ['12 RUE DU RHIN', '4 AVENUE DE COLMAR'][i] ?? '',
    }))
    const a = selectRouteAnalysis(routeApp({ routeState: readyState(twins) }))
    const rows = [...a.alternatives, ...a.otherCandidates]
    expect(rows).toHaveLength(twins.length)
    const said = rows.map((s) => tripName(a, s))
    expect(new Set(said).size).toBe(twins.length)
    expect(said).toContain('Eni · Av. de Colmar')
  })
})

describe('selectRouteAnalysis', () => {
  it('a tank that covers the trip yields a zero-stop plan, stations stay optional', () => {
    // 70 % of 50 L → 538 km of autonomy for 260 km of route
    const a = selectRouteAnalysis(routeApp())
    expect(a.plan?.status).toBe('direct')
    expect(a.planStops).toEqual([])
    expect(a.purchaseCostCents).toBe(0)
    expect(a.showLimit).toBe(false)
    expect(a.arrival?.kind).toBe('direct')
    // Cheap corridor stations are still offered — as alternatives, never as
    // a required or « optimal » stop
    expect(a.alternatives.length).toBeGreaterThan(0)
  })

  it('a low departure tank forces a plan that starts at a REACHABLE station', () => {
    // 10 % of 50 L at 6,5 L/100 km → limit KM 60: only the on-route station
    // (KM 55) can open the plan, whatever the strategy prefers further on
    for (const routeMode of ['balanced', 'price', 'detour'] as const) {
      const a = selectRouteAnalysis(routeApp({ startTankPct: 10, routeMode }))
      expect(a.showLimit).toBe(true)
      expect(a.limitKm).toBe(60)
      expect(a.plan?.status).toBe('planned')
      expect(a.planStops[0].station.id).toBe('on-route-pricey')
    }
  })

  it('shows no range limit past the destination', () => {
    // A full tank covers the 260 km: the stop is the driver's wish, or the
    // price of arriving with a full tank
    const wished = selectRouteAnalysis(
      routeApp({ startTankPct: 100, plannedStops: { 'on-route-pricey': true } }),
    )
    expect(wished.plan?.status).toBe('planned')
    expect(wished.limitKm).toBeGreaterThan(ROUTE_KM)
    expect(wished.showLimit).toBe(false)
    const fuller = selectRouteAnalysis(routeApp({ startTankPct: 70, arrivalTankPct: 80 }))
    expect(fuller.plan?.status).toBe('planned')
    expect(fuller.limitKm).toBeGreaterThan(ROUTE_KM)
    expect(fuller.showLimit).toBe(false)
  })

  it('names the added stop that makes the trip impossible', () => {
    // 57 km in the tank: 'off' is 50 km down the road and 10 km beside it
    const off = corridorStation('off', 1.6, 50, 10)
    const near = corridorStation('near', 1.7, 55, 0)
    const at = (stations: RouteStation[], ...picks: string[]) =>
      selectRouteAnalysis(
        routeApp({
          startTankPct: 10,
          routeState: readyState(stations),
          plannedStops: Object.fromEntries(picks.map((id) => [id, true])),
        }),
      )
    const blocked = at([off, near], 'off')
    expect(blocked.plan?.status).toBe('infeasible')
    expect(blocked.blockingStop?.id).toBe('off')
    expect(at([off, near], 'off', 'near').blockingStop?.id).toBe('off')
    expect(at([off, near], 'near').blockingStop).toBeNull()
    // Without that stop the trip is as impossible: it is not to blame
    const stranded = at([off], 'off')
    expect(stranded.plan?.status).toBe('infeasible')
    expect(stranded.blockingStop).toBeNull()
  })

  it('plans no stop on a price older than 30 days while another will do', () => {
    const hoursAt = Date.parse('2026-12-23T12:00:00Z')
    const aged = (days: number) =>
      CORRIDOR.map((s) =>
        s.id !== 'balanced'
          ? s
          : {
              ...s,
              prices: {
                diesel: {
                  value: 1.55,
                  updatedAt: new Date(hoursAt - days * 86_400_000).toISOString(),
                },
              },
            },
      )
    const stops = (stations: RouteStation[]) =>
      selectRouteAnalysis(
        routeApp({ hoursAt, startTankPct: 10, routeMode: 'price', routeState: readyState(stations) }),
      ).planStops.map((p) => p.station.id)
    expect(stops(aged(29))).toContain('balanced')
    expect(stops(aged(31))).not.toContain('balanced')
    // The only pump there is
    expect(stops([{ ...aged(31)[1], kmAlong: 50 }])).toEqual(['balanced'])
  })

  it('the strategy changes the plan, and the cheap-but-far pump loses on real detour cost', () => {
    const price = selectRouteAnalysis(routeApp({ startTankPct: 10, routeMode: 'price' }))
    const detour = selectRouteAnalysis(routeApp({ startTankPct: 10, routeMode: 'detour' }))
    // Detour: one forced stop, no hop to a cheaper pump
    expect(detour.planStops.map((p) => p.station.id)).toEqual(['on-route-pricey'])
    // Price: tops up at the forced stop, buys the bulk at the cheap
    // on-corridor pump. The 1,52 € sticker never wins: its 8 km off-road
    // access burns more fuel than the 3 ct/L discount pays for — it stays
    // an alternative.
    const priceIds = price.planStops.map((p) => p.station.id)
    expect(priceIds.slice(0, 2)).toEqual(['on-route-pricey', 'balanced'])
    expect(priceIds).not.toContain('cheapest-far-detour')
    expect(price.planStops[0].stop.purchasedLitres).toBeLessThan(
      price.planStops[1].stop.purchasedLitres,
    )
    expect(price.alternatives.map((s) => s.id)).toContain('cheapest-far-detour')
    // A plan stop states what to buy there, in integer cents
    for (const p of price.planStops) {
      expect(p.stop.purchaseCostCents).toBe(
        Math.round((p.stop.purchasedLitres * p.stop.priceMilli) / 10),
      )
    }
  })

  it('keeping an advised stop changes nothing, a station from outside takes the place it can', () => {
    const stopsWith = (...ids: string[]) =>
      selectRouteAnalysis(
        routeApp({
          startTankPct: 10,
          routeMode: 'price',
          plannedStops: Object.fromEntries(ids.map((id) => [id, true])),
        }),
      ).planStops.map((p) => [p.station.id, p.stop.purchasedLitres])
    const advised = stopsWith()
    expect(advised.map(([id]) => id)).toEqual(['on-route-pricey', 'balanced'])
    expect(stopsWith('on-route-pricey')).toEqual(advised)
    expect(stopsWith('balanced')).toEqual(advised)
    expect(stopsWith('on-route-pricey', 'balanced')).toEqual(advised)
    // 'max' is not advised: the kept stop stays, the other one is not needed
    expect(stopsWith('on-route-pricey', 'max').map(([id]) => id)).toEqual(['on-route-pricey', 'max'])
  })

  it('tells a picked stop from one the trip needs and from one the strategy advises', () => {
    const roles = (...ids: string[]) =>
      Object.fromEntries(
        selectRouteAnalysis(
          routeApp({
            startTankPct: 10,
            routeMode: 'price',
            plannedStops: Object.fromEntries(ids.map((id) => [id, true])),
          }),
        ).planStops.map((p) => [p.station.id, p.role]),
      )
    expect(roles()).toEqual({ 'on-route-pricey': 'advised', balanced: 'advised' })
    // 'balanced' is out of reach of the tank at departure
    expect(roles('balanced')).toEqual({ 'on-route-pricey': 'needed', balanced: 'picked' })
    expect(roles('max')).toEqual({ 'on-route-pricey': 'needed', max: 'picked' })
    // 'on-route-pricey' would do alone: the other one is only cheaper
    expect(roles('on-route-pricey')).toEqual({ 'on-route-pricey': 'picked', balanced: 'advised' })
  })

  it('says what a stop costs over the stop of the cheapest plan, and nothing on that one', () => {
    const stations = [corridorStation('on-road', 1.9, 40), corridorStation('off-road', 1.6, 40, 1)]
    const detour = routeApp({ startTankPct: 20, routeMode: 'detour', routeState: readyState(stations) })
    const price = { ...detour, routeMode: 'price' as const }
    const [dear] = selectRouteAnalysis(detour).planStops
    const [cheap] = selectRouteAnalysis(price).planStops
    expect([dear.station.id, cheap.station.id]).toEqual(['on-road', 'off-road'])
    expect(selectStopGap(detour, dear)).toBe(0.3)
    expect(selectStopGap(price, cheap)).toBeNull()
  })

  it('says no gap when a plan has several stops, the first one shared or not', () => {
    const detour = routeApp({ startTankPct: 10, routeMode: 'detour' })
    const price = { ...detour, routeMode: 'price' as const }
    const [first] = selectRouteAnalysis(detour).planStops
    const stops = selectRouteAnalysis(price).planStops
    expect(stops.length).toBeGreaterThan(1)
    expect(stops[0].station.id).toBe(first.station.id)
    for (const [a, view] of [[detour, first], ...stops.map((v) => [price, v] as const)] as const) {
      expect(selectStopGap(a, view)).toBeNull()
    }
  })

  it('puts the strategies side by side, those with the same stops as one option', () => {
    const base = routeApp({ startTankPct: 10 })
    const options = selectRouteOptions(base)
    expect(options.flatMap((o) => o.modes).sort()).toEqual(['balanced', 'detour', 'price'])
    const stopsOf = (routeMode: AppStore['routeMode']) =>
      selectRouteAnalysis({ ...base, routeMode }).planStops
    const keys = options.map((o) => {
      const [first, ...rest] = o.modes.map((mode) => stopsOf(mode).map((p) => p.station.id).join())
      expect(rest.every((k) => k === first)).toBe(true)
      return first
    })
    expect(new Set(keys).size).toBe(options.length)

    // One stop: the price on its sign. Several: the average over the litres
    const { detourMinById } = selectRouteAnalysis(base)
    for (const o of options) {
      const plan = stopsOf(o.modes[0])
      const litres = plan.reduce((sum, p) => sum + p.stop.purchasedLitres, 0)
      const cost = plan.reduce((sum, p) => sum + p.stop.purchasedLitres * p.stop.priceMilli, 0)
      expect(o.price).toBeCloseTo(cost / litres / 1000, 2)
      expect(o.detourMin).toBe(plan.reduce((sum, p) => sum + detourMinById[p.station.id], 0))
    }
  })

  it('makes one option of two stops that show the same price and the same minutes', () => {
    const near = corridorStation('near', 1.804, 40)
    const twin = corridorStation('twin', 1.796, 60, 0.1)
    const stopOf = (stations: RouteStation[], routeMode: AppStore['routeMode']) =>
      selectRouteAnalysis(routeApp({ startTankPct: 20, routeMode, routeState: readyState(stations) }))
        .planStops.map((p) => p.station.id)
        .join()
    const optionsOf = (stations: RouteStation[]) =>
      selectRouteOptions(routeApp({ startTankPct: 20, routeState: readyState(stations) }))

    expect([stopOf([near, twin], 'price'), stopOf([near, twin], 'detour')]).toEqual(['twin', 'near'])
    expect(optionsOf([near, twin])).toEqual([])

    // One cent and one minute apart on screen
    expect(optionsOf([near, corridorStation('cheaper', 1.794, 60, 0.5)])).toHaveLength(2)
  })

  it('makes one option of a strategy and another no better on the price nor on the minutes', () => {
    const figures = (stations: RouteStation[]) =>
      selectRouteOptions(routeApp({ startTankPct: 20, routeState: readyState(stations) })).map((o) => [
        o.modes,
        o.price.toFixed(2),
        o.detourMin,
      ])
    const onRoad = corridorStation('on-road', 1.95, 40, 0)
    const near = corridorStation('near', 1.834, 50, 0.25)
    // Lower by less than a cent, a minute more
    const cheapest = corridorStation('cheapest', 1.826, 60, 0.5)
    expect(figures([onRoad, near, cheapest])).toEqual([
      [['balanced', 'price'], '1.83', 1],
      [['detour'], '1.95', 0],
    ])
    // The same gap, seen on screen
    expect(figures([onRoad, corridorStation('near', 1.836, 50, 0.25), corridorStation('cheapest', 1.828, 60, 0.5)])).toHaveLength(3)
    // Two such options leave nothing to choose
    expect(figures([near, cheapest])).toEqual([])
  })

  it('keeps the strategy in use as an option of its own, with the figures of its plan', () => {
    const stations = [
      corridorStation('on-road', 1.95, 40, 0),
      corridorStation('near', 1.834, 50, 0.25),
      corridorStation('cheapest', 1.826, 60, 0.5),
    ]
    const routeState = readyState(stations)
    const seen = (['balanced', 'price', 'detour', 'balanced'] as const).map((routeMode) => {
      const a = routeApp({ startTankPct: 20, routeMode, routeState })
      const options = selectRouteOptions(a)
      const lit = options.filter((o) => o.modes.includes(routeMode))
      const { planStops, detourMinById } = selectRouteAnalysis(a)
      expect(planStops).toHaveLength(1)
      expect(lit).toHaveLength(1)
      expect([lit[0].price, lit[0].detourMin]).toEqual([
        planStops[0].stop.priceMilli / 1000,
        detourMinById[planStops[0].station.id],
      ])
      return options.map((o) => o.modes)
    })
    const joined = [['balanced', 'price'], ['detour']]
    expect(seen).toEqual([joined, [['balanced'], ['price'], ['detour']], joined, joined])
  })

  it('offers no option when every strategy stops at the same place, or none does', () => {
    const only = corridorStation('only', 1.7, 40)
    expect(
      selectRouteOptions(routeApp({ startTankPct: 10, routeState: readyState([only]) })),
    ).toEqual([])
    expect(selectRouteOptions(routeApp({ startTankPct: 100 }))).toEqual([])
  })

  it('keeps the options of the strategies when a stop is added by hand', () => {
    const base = routeApp({ startTankPct: 10 })
    const picked = { ...base, plannedStops: { 'cheapest-far-detour': true } }
    expect(selectRouteAnalysis(picked).planStops.map((p) => p.station.id)).toContain(
      'cheapest-far-detour',
    )
    expect(selectRouteOptions(picked)).toEqual(selectRouteOptions(base))
  })

  it('judges a price against every station of the trip', () => {
    const stations = [1.6, 1.61, 1.75, 1.78, 1.95].map((p, i) => corridorStation(`p${i}`, p, 20 * i))
    const a = routeApp({ routeState: readyState(stations) })
    expect(stations.map((s) => routeStationTier(a, s))).toEqual(['deal', 'deal', 'mid', 'mid', 'high'])
  })

  it('picks WHICH alternatives to offer by the selected strategy', () => {
    // Six candidates for four slots, so the chip decides who makes the cut:
    // four sticker-priced pumps right on the road, two bargains 10 km off it.
    // A full tank crosses without a stop, so all six are alternatives.
    const wide: RouteStation[] = [
      corridorStation('onroute-a', 1.8, 40, 0),
      corridorStation('onroute-b', 1.82, 80, 0),
      corridorStation('far-cheap-1', 1.5, 100, 10),
      corridorStation('onroute-c', 1.84, 120, 0),
      corridorStation('onroute-d', 1.86, 160, 0),
      corridorStation('far-cheap-2', 1.51, 200, 10),
    ]
    const offered = (routeMode: RouteMode) =>
      selectRouteAnalysis(routeApp({ routeMode, routeState: readyState(wide) })).alternatives.map(
        (s) => s.id,
      )

    // « Price » folds the fuel burnt reaching the pump into the per-litre price:
    // 30 ct/L still pays for 13 km of access, so both bargains make the cut.
    expect(offered('price')).toContain('far-cheap-1')
    expect(offered('price')).toContain('far-cheap-2')
    // « Least detour » ranks on the minutes the halt adds — the same two
    // bargains cost ~40 min each and lose every slot to the on-route pumps.
    expect(offered('detour')).toEqual(['onroute-a', 'onroute-b', 'onroute-c', 'onroute-d'])
  })

  it('offers the best pump of each place, not several pumps of one town', () => {
    // Three good prices packed at the departure, then one fair pump per town
    // down the road. Ranked alone, the departure trio takes three of the four
    // rows and the road past KM 3 gets a single mention.
    const wide: RouteStation[] = [
      corridorStation('town-best', 1.6, 2, 0),
      corridorStation('town-second', 1.61, 3, 0),
      corridorStation('town-third', 1.62, 4, 0),
      corridorStation('mid-a', 1.7, 60, 0),
      corridorStation('mid-b', 1.72, 110, 0),
      corridorStation('last-before-arrival', 1.75, 200, 0),
    ]
    const a = selectRouteAnalysis(routeApp({ routeMode: 'price', routeState: readyState(wide) }))

    expect(a.alternatives.map((s) => s.id)).toEqual([
      'town-best',
      'mid-a',
      'mid-b',
      'last-before-arrival',
    ])
    // The pumps the list has no row for are still handed over, best first —
    // the route map draws them as dots
    expect(a.otherCandidates.map((s) => s.id)).toEqual(['town-second', 'town-third'])
  })

  describe('with several stops', () => {
    const KM = 1000
    const route: Route = {
      polyline: Array.from({ length: 201 }, (_, i) => north((KM / 200) * i)),
      distanceKm: KM,
      durationMin: 700,
    }
    const trip = (stations: RouteStation[], over: Partial<AppStore> = {}) =>
      routeApp({
        routeMode: 'price',
        tank: 45,
        consumption: 6.5,
        startTankPct: 40,
        arrivalTankPct: 10,
        toPoint: north(KM),
        routeState: commitCorridor(
          commitGeometry(beginGeometry(initialRouteState, 'k'), 'k', route, ENDS, TRIP),
          'k',
          stations,
        ),
        ...over,
      })
    // Barcelona to Paris: cheap near the departure, dear after the border
    const cheap = [1.42, 1.44, 1.45, 1.46, 1.47, 1.48].map((price, i) =>
      corridorStation(`cheap-${i}`, price, 90 - i * 12),
    )
    const dear = [1.8, 1.82, 1.84, 1.86].map((price, i) =>
      corridorStation(`dear-${i}`, price, 600 - i * 15),
    )

    it('deals the other stations to the stops, each able to take the place of its own', () => {
      const base = trip([...cheap, ...dear])
      const a = selectRouteAnalysis(base)
      expect(a.planStops.map((p) => p.station.id)).toEqual(['cheap-0', 'dear-0'])
      expect(a.alternatives.map((s) => s.id)).toEqual(['cheap-2', 'cheap-1', 'dear-2', 'dear-1'])

      for (const s of a.alternatives) {
        const swapped = selectRouteAnalysis({ ...base, plannedStops: { [s.id]: true } })
        expect(swapped.planStops.map((p) => p.station.id)).toContain(s.id)
        expect(swapped.planStops.length).toBeLessThanOrEqual(a.planStops.length)
      }
    })

    describe('a station added', () => {
      // Cheaper and cheaper: four stops, where one or two would do. A dearer
      // pump 30 km before each.
      const stops = [150, 370, 590, 810]
      const road = stops.flatMap((km, i) => [
        corridorStation(`stop-${i}`, 1.7 - i / 10, km),
        corridorStation(`other-${i}`, 1.75, km - 30),
      ])
      const planWith = (picks: string[], stations = road, over: Partial<AppStore> = {}) =>
        selectRouteAnalysis(
          trip(stations, {
            plannedStops: Object.fromEntries(picks.map((id) => [id, true])),
            ...over,
          }),
        )
      const ids = (a: ReturnType<typeof selectRouteAnalysis>) => a.planStops.map((p) => p.station.id)

      it('takes the place of the nearest stop, and leaves the others', () => {
        const advised = ['stop-0', 'stop-1', 'stop-2', 'stop-3']
        expect(ids(planWith([]))).toEqual(advised)
        for (let i = 0; i < 4; i++) {
          const a = planWith([`other-${i}`])
          expect(ids(a)).toEqual(advised.map((id, k) => (k === i ? `other-${i}` : id)))
          expect(a.planStops.map((p) => p.role)).toEqual(
            advised.map((_, k) => (k === i ? 'picked' : 'advised')),
          )
        }
      })

      it('leaves a stop that is picked too, and takes the next one', () => {
        expect(ids(planWith(['other-1', 'other-2']))).toEqual(['stop-0', 'other-1', 'other-2', 'stop-3'])
        expect(ids(planWith(['stop-1', 'other-2']))).toEqual(['stop-0', 'stop-1', 'other-2', 'stop-3'])
        // Nothing left to replace but the stop picked beside it
        const both = ids(planWith(['stop-0', 'other-0']))
        expect(both).toEqual(expect.arrayContaining(['stop-0', 'other-0']))
      })

      it('drops a stop left with nothing to buy', () => {
        // Too far off the road to be advised, but a full tank there arrives,
        // for less than at the last stop
        const aside = corridorStation('aside', 1.35, 580, 15)
        expect(ids(planWith([], [...road, aside]))).toEqual(['stop-0', 'stop-1', 'stop-2', 'stop-3'])
        expect(ids(planWith(['aside'], [...road, aside]))).toEqual(['stop-0', 'stop-1', 'aside'])
      })

      it('that can replace none asks for the fewest others', () => {
        const near = corridorStation('near', 1.9, 5)
        const a = planWith(['near'], [...road, near])
        expect(ids(a)[0]).toBe('near')
        expect(a.planStops[0].role).toBe('picked')
        expect(a.plan?.status).toBe('planned')
      })

      it('does not keep a stop that it makes the trip reach closed', () => {
        const leave = new Date(2026, 11, 23, 6, 0).getTime()
        const aside = corridorStation('aside', 1.75, 130, 5)
        const minute = planWith([]).planStops[1].stop.arrivalAtMinute
        const planClosing = (inMinutes: number, ...picks: string[]) => {
          const ranges = [{ open: 0, close: Math.round(6 * 60 + minute + inMinutes) }]
          const hours = {
            auto24: false,
            days: Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [d, { closed: false, ranges }])),
          }
          const stations = [...road, aside].map((s) => (s.id === 'stop-1' ? { ...s, hours } : s))
          return ids(planWith(picks, stations, { hoursAt: leave }))
        }
        expect(planClosing(3)).toContain('stop-1')
        expect(planClosing(120, 'aside')).toEqual(['aside', 'stop-1', 'stop-2', 'stop-3'])
        expect(planClosing(3, 'aside')).toContain('aside')
        expect(planClosing(3, 'aside')).not.toContain('stop-1')
      })
    })

    it('says what the page of a station can change of the trip', () => {
      // More stations than the plan is computed on
      const road = Array.from({ length: 60 }, (_, i) =>
        corridorStation(`s-${i}`, 1.6 + ((i * 7) % 23) / 100, 12 + i * 16),
      )
      const others = [
        { ...corridorStation('no-diesel', 1.6, 200), prices: { e10: { value: 1.6 } } },
        corridorStation('at-the-door', 1.6, 0.5),
      ]
      const base = trip([...road, ...others])
      const candidates = selectPlanCandidates(base).map((c) => c.station.id)
      const advised = selectRouteAnalysis(base).planStops.map((p) => p.station.id)
      const thinnedOut = road.find((s) => !candidates.includes(s.id))!
      const other = candidates.find((id) => !advised.includes(id))!
      expect(selectTripStopAction(base, advised[0])).toBe('keep')
      expect(selectTripStopAction(base, other)).toBe('add')
      expect(selectTripStopAction(base, thinnedOut.id)).toBe('add')
      expect(selectTripStopAction(base, 'no-diesel')).toBeNull()
      expect(selectTripStopAction(base, 'at-the-door')).toBeNull()

      const picked = { ...base, plannedStops: { [advised[0]]: true, [thinnedOut.id]: true } }
      expect(selectTripStopAction(picked, thinnedOut.id)).toBe('remove')
      // Without the pick the trip stops there all the same
      expect(selectTripStopAction(picked, advised[0])).toBe('kept')
    })

    it('gives the rows of a stop that nothing can replace to the others', () => {
      // Too far on for the tank of the departure, too far back to arrive
      const between = corridorStation('between', 1.95, 300)
      const a = selectRouteAnalysis(trip([...cheap, dear[0], between]))
      expect(a.planStops.map((p) => p.station.id)).toEqual(['cheap-0', 'dear-0'])
      expect(a.alternatives.map((s) => s.id)).toEqual(['cheap-4', 'cheap-3', 'cheap-2', 'cheap-1'])
    })

    it('has a row for every stop of a very long trip', () => {
      const road = Array.from({ length: 24 }, (_, i) =>
        corridorStation(`s${i}`, i % 4 === 1 ? 1.6 : 1.7 + i / 1000, 40 * i + 10),
      )
      const a = selectRouteAnalysis(trip(road, { tank: 20, startTankPct: 50 }))
      const kms = a.planStops.map((p) => p.station.kmAlong)
      expect(kms.length).toBeGreaterThan(4)
      expect(a.alternatives).toHaveLength(kms.length)
      for (let k = 0; k < kms.length; k++) {
        const between = (s: RouteStation) =>
          s.kmAlong > (kms[k - 1] ?? 0) && s.kmAlong < (kms[k + 1] ?? KM)
        expect(a.alternatives.some(between)).toBe(true)
      }
    })
  })

  it('fills the list from the ranking when the road holds fewer places than rows', () => {
    const wide: RouteStation[] = [
      corridorStation('town-best', 1.6, 2, 0),
      corridorStation('town-second', 1.61, 3, 0),
      corridorStation('town-third', 1.62, 4, 0),
      corridorStation('elsewhere', 1.7, 120, 0),
    ]
    const a = selectRouteAnalysis(routeApp({ routeMode: 'price', routeState: readyState(wide) }))

    // Two places only: a short list would hide two real options
    expect(a.alternatives.map((s) => s.id)).toEqual([
      'town-best',
      'town-second',
      'town-third',
      'elsewhere',
    ])
    expect(a.otherCandidates).toEqual([])
  })

  it('never lists a plan stop among the other candidates', () => {
    const a = selectRouteAnalysis(routeApp({ startTankPct: 10, routeMode: 'price' }))
    const planIds = a.planStops.map((p) => p.station.id)
    expect(planIds.length).toBeGreaterThan(0)
    for (const s of [...a.alternatives, ...a.otherCandidates]) expect(planIds).not.toContain(s.id)
  })

  it('ranks alternatives on the strategy alone, not on the departure tank reach', () => {
    // A low tank makes only the first stations reachable without stopping, and
    // they are the WORST of the corridor here: two pumps far off the road at
    // KM 8-10. Ranking reach first would hand them the list on a 25 % tank,
    // though an alternative is swapped INTO the plan and reached after
    // earlier stops.
    const wide: RouteStation[] = [
      corridorStation('near-but-far-off-a', 1.7, 8, 12),
      corridorStation('near-but-far-off-b', 1.72, 10, 12),
      corridorStation('opener', 1.9, 50, 0),
      corridorStation('far-on-route-cheap', 1.55, 150, 0),
      corridorStation('far-on-route-fair', 1.6, 200, 0),
      corridorStation('far-on-route-ok', 1.62, 215, 0),
      corridorStation('far-on-route-meh', 1.66, 230, 0),
    ]
    const a = selectRouteAnalysis(
      routeApp({ startTankPct: 25, routeMode: 'balanced', routeState: readyState(wide) }),
    )
    const ids = a.alternatives.map((s) => s.id)
    expect(a.limitKm).toBe(140)
    // Three of the four slots go to stations BEYOND the no-stop limit…
    expect(ids).toEqual(
      expect.arrayContaining(['far-on-route-fair', 'far-on-route-ok', 'far-on-route-meh']),
    )
    // …so the cut fell on the strategy score, not on reach: of the two 12 km
    // off-road pumps sitting inside it, only the better-scoring one survives.
    // Ranking reach first would have handed both a slot.
    expect(ids).toContain('near-but-far-off-a')
    expect(ids).not.toContain('near-but-far-off-b')
  })

  it('no reachable station at all → infeasible, with the arrival saying so', () => {
    const a = selectRouteAnalysis(
      routeApp({
        startTankPct: 10,
        routeState: readyState(CORRIDOR.filter((s) => s.kmAlong > 100)),
      }),
    )
    expect(a.plan?.status).toBe('infeasible')
    expect(a.plan?.diagnostics?.noStationInRange).toBe(true)
    expect(a.arrival).toEqual({ kind: 'autonomyShort' })
    expect(a.planStops).toEqual([])
    // The advice holds: with that tank there is a plan, 5 % below there is none
    const pct = a.leaveWithPct!
    const statusAt = (startTankPct: number) =>
      selectRouteAnalysis(
        routeApp({ startTankPct, routeState: readyState(CORRIDOR.filter((s) => s.kmAlong > 100)) }),
      ).plan?.status
    expect(pct % 5).toBe(0)
    expect(statusAt(pct)).not.toBe('infeasible')
    expect(statusAt(pct - 5)).toBe('infeasible')
  })

  it('names the fuels sold along a trip where no station has its own', () => {
    const sold = (id: string, km: number, prices: Station['prices'], outages?: Station['outages']) => ({
      ...corridorStation(id, 1.7, km),
      prices,
      outages,
    })
    const road = [
      sold('a', 40, { diesel: { value: 1.7 } }),
      sold('b', 90, { unleaded95: { value: 1.8 }, diesel: { value: 1.7 } }),
    ]
    const tripOf = (over: Partial<AppStore>, stations = road) => {
      const a = routeApp({ fuel: 'unleaded98', startTankPct: 10, routeState: readyState(stations), ...over })
      const analysis = selectRouteAnalysis(a)
      return { analysis, stage: stageSentence(a.routeState, analysis, 10, a.fuel) }
    }
    const { analysis, stage } = tripOf({})
    expect(analysis.plan?.status).toBe('infeasible')
    expect(analysis.soldInstead).toEqual(['diesel', 'unleaded95'])
    expect(analysis.leaveWithPct).toBeGreaterThan(10)
    expect(stage).toBe(m.ribbon_fuel_not_sold({ fuel: m.fuel_unleaded98() }))

    // A tank that is enough, a station out of it, one that has it out of reach
    expect(tripOf({ startTankPct: 100 }).analysis.soldInstead).toBeNull()
    const out = sold('c', 120, {}, { unleaded98: { since: new Date().toISOString() } })
    expect(tripOf({}, [...road, out]).analysis.soldInstead).toBeNull()
    const far = sold('d', 200, { unleaded98: { value: 1.9 } })
    expect(tripOf({}, [...road, far]).analysis.soldInstead).toBeNull()
    // Nothing known of the road, or nothing sold on it
    expect(tripOf({}, []).analysis.soldInstead).toBeNull()
    const missing = readyState(road)
    expect(tripOf({ routeState: { ...missing, corridorMissing: ['es'] } }).analysis.soldInstead).toBeNull()
  })

  it('the range limit shrinks by the motorway factor, matching the optimizer reach', () => {
    // 260 km in 130 min → 120 km/h: the flat limit (≈ 61.5 km → 60) would
    // sit past the point where the plan says the car runs dry
    const motorway: Route = { ...ROUTE, durationMin: 130 }
    const routeState = commitCorridor(
      commitGeometry(beginGeometry(initialRouteState, 'k'), 'k', motorway, ENDS, TRIP),
      'k',
      CORRIDOR.filter((s) => s.kmAlong > 100),
    )
    const a = selectRouteAnalysis(routeApp({ startTankPct: 10, routeState }))
    expect(a.plan?.status).toBe('infeasible')
    const reach = a.plan?.diagnostics?.furthestReachableKm ?? NaN
    expect(reach).toBeLessThan(55)
    expect(a.limitKm).toBe(Math.round(reach / 10) * 10)
    expect(a.limitKm).toBe(50)
    expect(a.arrival).toEqual({ kind: 'autonomyShort' })
  })

  describe('tripStops — what « Start the trip » hands to Maps', () => {
    it('is the plan in driving order, not only the stops the user pinned', () => {
      // Nothing pinned: the CTA must still carry the stops the plan needs —
      // launching the pins alone would drive past the fuel the tank requires
      const a = selectRouteAnalysis(routeApp({ startTankPct: 10, routeMode: 'price' }))
      expect(a.plannedStops).toEqual([])
      expect(a.planStops.length).toBeGreaterThan(0)
      expect(a.tripStops?.map((s) => s.id)).toEqual(a.planStops.map((p) => p.station.id))
      const kms = a.tripStops!.map((s) => s.kmAlong)
      expect(kms).toEqual([...kms].sort((x, y) => x - y))
    })

    it('carries a pinned stop, since the plan is constrained to include it', () => {
      const a = selectRouteAnalysis(routeApp({ plannedStops: { max: true } }))
      expect(a.tripStops?.map((s) => s.id)).toContain('max')
    })

    it('is empty for a trip that needs no stop — the CTA still starts it', () => {
      expect(selectRouteAnalysis(routeApp()).tripStops).toEqual([])
    })

    it('is null on an infeasible plan and before any plan stands', () => {
      const infeasible = selectRouteAnalysis(
        routeApp({
          startTankPct: 10,
          routeState: readyState(CORRIDOR.filter((s) => s.kmAlong > 100)),
        }),
      )
      expect(infeasible.plan?.status).toBe('infeasible')
      expect(infeasible.tripStops).toBeNull()
      const geometryOnly = commitGeometry(
        beginGeometry(initialRouteState, 'k'),
        'k',
        ROUTE,
        ENDS,
        TRIP,
      )
      expect(selectRouteAnalysis(app({ routeState: geometryOnly })).tripStops).toBeNull()
    })
  })

  it('a picked stop is constrained INTO the plan and its litres recomputed', () => {
    const a = selectRouteAnalysis(routeApp({ plannedStops: { max: true } }))
    expect(a.plan?.status).toBe('planned')
    expect(a.planStops.map((p) => p.station.id)).toContain('max')
    expect(a.invalidPlannedStopIds).toEqual([])
    expect(a.plannedStops.map((s) => s.id)).toEqual(['max'])
  })

  it('a picked stop without a usable price is flagged, not silently accepted', () => {
    const e10Only = {
      ...corridorStation('no-diesel', 1.8, 100),
      prices: { e10: { value: 1.8 } },
    }
    const a = selectRouteAnalysis(
      routeApp({
        routeState: readyState([...CORRIDOR, e10Only]),
        plannedStops: { 'no-diesel': true },
      }),
    )
    expect(a.invalidPlannedStopIds).toEqual(['no-diesel'])
  })

  it('runs on the geometric estimate until a matching matrix lands, then routed', () => {
    const base = routeApp()
    expect(selectRouteAnalysis(base).quality).toBe('estimated')

    const candidates = selectPlanCandidates(base)
    const key = travelMatrixKey(
      'demo',
      BASE,
      north(ROUTE_KM),
      candidates.map((c) => c.station.id),
      { avoidMotorway: false, avoidToll: false, vehicle: 'car' },
    )
    const n = candidates.length + 2
    const cells = Array.from({ length: n }, () =>
      Array.from({ length: n }, () => ({ distanceKm: 60, durationMin: 40 })),
    )
    const routed = selectRouteAnalysis(
      routeApp({ routeState: commitMatrix(beginMatrix(readyState(), key), key, cells) }),
    )
    expect(routed.quality).toBe('routed')
    // The displayed detour is measured on the SAME legs the plan runs on —
    // here every matrix cell is 40 min, so a lone stop anywhere adds
    // 40 + 40 − 40 = 40 min, whatever the load-time crow-flies estimate said
    for (const id of Object.keys(routed.detourMinById)) {
      expect(routed.detourMinById[id]).toBe(40)
    }
    // On estimated legs the same figure is ≈ the geometric estimate: an
    // on-route candidate adds nothing
    expect(selectRouteAnalysis(base).detourMinById['on-route-pricey']).toBe(0)
    // A stale matrix (candidate set moved on) must NOT be trusted
    const stale = selectRouteAnalysis(
      routeApp({ routeState: commitMatrix(beginMatrix(readyState(), 'other'), 'other', cells) }),
    )
    expect(stale.quality).toBe('estimated')
  })

  it('keys the legs on the standing trip, not on the form being edited', () => {
    const candidates = selectPlanCandidates(routeApp())
    const ids = candidates.map((c) => c.station.id)
    const opts = { avoidMotorway: false, avoidToll: false, vehicle: 'car' }
    const n = candidates.length + 2
    const cells = Array.from({ length: n }, () =>
      Array.from({ length: n }, () => ({ distanceKm: 60, durationMin: 40 })),
    )
    const standing = travelMatrixKey('demo', BASE, north(ROUTE_KM), ids, opts)
    const routeState = commitMatrix(beginMatrix(readyState(), standing), standing, cells)
    // A new departure, an avoid chip and another vehicle picked over the
    // finished route describe the NEXT trip: the standing plan keeps its legs
    const edited = routeApp({
      routeState,
      fromPoint: north(-40),
      toPoint: null,
      avoidToll: true,
      vehicle: 'motorcycle',
    })
    expect(selectRouteAnalysis(edited).quality).toBe('routed')
    // …and a matrix measured from the form's departure is not this trip's
    const fromForm = travelMatrixKey('demo', north(-40), north(ROUTE_KM), ids, opts)
    const foreign = routeApp({
      routeState: commitMatrix(beginMatrix(readyState(), fromForm), fromForm, cells),
      fromPoint: north(-40),
    })
    expect(selectRouteAnalysis(foreign).quality).toBe('estimated')
  })
})

// ── Cent arithmetic ──────────────────────────────────────────────────────────
describe('priceCents', () => {
  it('rounds to the displayed cent', () => {
    expect(priceCents(1.896)).toBe(190)
    expect(priceCents(1.904)).toBe(190)
    expect(priceCents(1.905)).toBe(191)
  })

  it('agrees with the price on screen for every tenth of a cent', () => {
    const shown = (v: number) => Number(fmtPrice(v).replace(/\D/g, ''))
    const apart = Array.from({ length: 2501 }, (_, i) => i / 1000).filter(
      (v) => priceCents(v) !== shown(v),
    )
    expect(apart).toEqual([])
    // A computed price has more decimals than that
    expect(priceCents(1.2549)).toBe(shown(1.2549))
  })
})

describe('the plan is computed once per set of inputs', () => {
  const base = routeApp({ startTankPct: 10 })

  it('stands through a change it does not depend on', () => {
    const { plan } = selectRouteAnalysis(base)
    expect(plan).not.toBeNull()
    const typing: AppStore = { ...base, toText: 'Par' }
    expect(selectRouteAnalysis(typing).plan).toBe(plan)
    expect(selectRouteOptions(typing)).toBe(selectRouteOptions(base))
  })

  it.each<Partial<AppStore>>([
    { routeState: { ...base.routeState } },
    { sourceId: 'fr' },
    { fuel: 'e10' },
    { tank: 40 },
    { consumption: 7 },
    { startTankPct: 50 },
    { arrivalTankPct: 20 },
    { plannedStops: {} },
    { hoursAt: base.hoursAt + 300_000 },
    { departAt: base.hoursAt + 3_600_000 },
  ])('is computed again with %o', (change) => {
    const { plan } = selectRouteAnalysis(base)
    expect(selectRouteAnalysis({ ...base, ...change }).plan).not.toBe(plan)
  })
})

describe('selectRouteAnalysis opening hours at arrival', () => {
  // Leaving at 20:00. A device-clock station id: no country, no zone.
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date(2026, 11, 23, 20, 0))
  })
  afterEach(() => vi.useRealTimers())

  const daily = (open: number, close: number) => ({
    auto24: false,
    days: Object.fromEntries(
      [1, 2, 3, 4, 5, 6, 7].map((d) => [d, { closed: false, ranges: [{ open: open * 60, close: close * 60 }] }]),
    ),
  })
  const at = (stations: RouteStation[], over: Partial<AppStore> = {}) =>
    selectRouteAnalysis(routeApp({ routeState: readyState(stations), ...over }))

  it('reads the hours when the plan stops there, not at departure', () => {
    // Open now, closed by the time the trip is 130 km down the road
    const stop = { ...corridorStation('closing', 1.5, 130), hours: daily(7, 21) }
    const a = at([stop], { plannedStops: { closing: true } })
    expect(a.planStops.map((p) => p.station.id)).toEqual(['closing'])
    const hours = a.hoursAtArrivalById.closing
    expect(hours.status).toEqual({ open: false, kind: 'closed' })
    expect(hours.at).toBe(Date.now() + a.planStops[0].stop.arrivalAtMinute * 60_000)
    expect(hours.timeZone).toBeUndefined()
  })

  it('covers the alternatives and says nothing of unknown hours', () => {
    const a = at(
      [
        { ...corridorStation('late', 1.6, 85), hours: daily(7, 23) },
        corridorStation('silent', 1.6, 150),
      ],
      { startTankPct: 100 },
    )
    expect(a.alternatives.map((s) => s.id)).toEqual(['late', 'silent'])
    expect(a.hoursAtArrivalById.late.status).toEqual({
      open: true,
      kind: 'openUntil',
      atMinutes: 23 * 60,
    })
    expect(a.hoursAtArrivalById).not.toHaveProperty('silent')
  })

  it('times a station after the stops of the plan before it', () => {
    const open = (id: string, km: number, offRouteKm: number) => ({
      ...corridorStation(id, 1.6, km, offRouteKm),
      hours: daily(0, 24),
    })
    const stations = [open('first', 40, 0), open('stopA', 80, 3), open('between', 100, 0), open('stopB', 150, 3), open('last', 175, 0)]
    const minutes = (plannedStops: Record<string, boolean>) => {
      const a = at(stations, { startTankPct: 100, plannedStops })
      return (id: string) => (a.hoursAtArrivalById[id].at - Date.now()) / 60_000
    }
    const alone = minutes({})
    const planned = minutes({ stopA: true, stopB: true })
    const hours = stations.map((s) => planned(s.id))
    expect(hours).toEqual([...hours].sort((x, y) => x - y))
    // No stop before it: straight from the departure
    expect(planned('first')).toBe(alone('first'))
    // The halts, and the detours of 3 km
    const later = (id: string) => planned(id) - alone(id)
    expect(later('between')).toBeGreaterThan(4)
    expect(later('last')).toBeGreaterThan(later('between') + 4)
  })

  it('reaches the other pump of a place after the stop there, whatever their ids', () => {
    const minuteOf = (stop: string, other: string) => {
      const pumps = [corridorStation(stop, 1.6, 120, 3), { ...corridorStation(other, 1.9, 120), hours: daily(0, 24) }]
      const a = at(pumps, { startTankPct: 100, plannedStops: { [stop]: true } })
      expect(a.planStops.map((p) => p.station.id)).toEqual([stop])
      const minute = (a.hoursAtArrivalById[other].at - Date.now()) / 60_000
      expect(minute).toBeGreaterThan(a.planStops[0].stop.arrivalAtMinute + 4)
      return minute
    }
    expect(minuteOf('a', 'b')).toBeCloseTo(minuteOf('b', 'a'), 5)
  })

  it('reads whether an alternative is closed after the stops before it', () => {
    // The first stop costs 4 minutes and its detour: past the closing time
    const straight = at([{ ...corridorStation('b', 1.6, 175), hours: daily(0, 24) }], { startTankPct: 100 })
    const minute = (straight.hoursAtArrivalById.b.at - new Date(2026, 11, 23).getTime()) / 60_000
    const closing = {
      ...corridorStation('b', 1.6, 175),
      hours: daily(7, (Math.ceil(minute) + 2) / 60),
    }
    const status = (plannedStops: Record<string, boolean>) =>
      at([corridorStation('a', 1.6, 80, 3), closing], { startTankPct: 100, plannedStops }).hoursAtArrivalById.b
        .status.open
    expect(status({})).toBe(true)
    expect(status({ a: true })).toBe(false)
  })

  it('tells the arrival on the clock of the station, across a zone border', () => {
    vi.setSystemTime(new Date('2026-12-23T19:00:00Z'))
    const hours = daily(7, 22)
    const inSpain = { ...corridorStation('es-1', 1.5, 130), hours }
    const inPortugal = { ...corridorStation('pt-1', 1.5, 130), hours }
    const zone = (s: RouteStation) =>
      at([s], { plannedStops: { [s.id]: true } }).hoursAtArrivalById[s.id].timeZone
    expect(zone(inSpain)).toBe('Europe/Madrid')
    expect(zone(inPortugal)).toBe('Europe/Lisbon')
  })

  it('tells the arrival of the trip on the clock of the station nearest to it', () => {
    const a = at([corridorStation('pt-1', 1.5, 230), corridorStation('es-1', 1.5, 60)])
    expect(a.arrivalTimeZone).toBe('Europe/Lisbon')
    expect(at([corridorStation('demo', 1.5, 60)]).arrivalTimeZone).toBeUndefined()
  })

  it('tells the arrival across the Channel on the clock of London', () => {
    const base = routeApp({})
    const route = { ...base.routeState.route!, polyline: [{ lat: 48.86, lng: 2.35 }, { lat: 51.5, lng: -0.12 }] }
    const calais = { ...corridorStation('fr-1', 1.5, 200), lat: 50.95, lng: 1.86 }
    const trip: AppStore = { ...base, routeState: { ...base.routeState, route, stations: [calais] } }
    expect(selectRouteAnalysis(trip).arrivalTimeZone).toBe('Europe/London')
  })
})

describe('closed stations', () => {
  const NIGHT = new Date(2026, 11, 23, 2, 30).getTime()
  const days = (range: { open: number; close: number }) =>
    Object.fromEntries([1, 2, 3, 4, 5, 6, 7].map((d) => [d, { closed: false, ranges: [range] }]))
  const byDay = { auto24: false, days: days({ open: 6 * 60 + 30, close: 22 * 60 }) }
  const always = { auto24: true, days: {} }
  const zone = (...data: Station[]) =>
    app({
      hoursAt: NIGHT,
      stations: { status: 'ready', data, activeSource: 'demo', refreshing: false },
    } as Partial<AppStore>)
  const at = (id: string, price: number, hours?: Station['hours']) =>
    station({ id, prices: diesel(price), hours })

  it('crowns the best open station, and ranks the closed one last', () => {
    const a = zone(at('shut', 1.6, byDay), at('open', 1.65, always))
    expect(selectRecommended(a)?.id).toBe('open')
    const order = (over: Partial<AppStore>) => selectSorted({ ...a, ...over }).map((s) => s.id)
    expect(order({ sort: 'recommended' })).toEqual(['open', 'shut'])
    // It keeps its place in the orders that promise one thing
    expect(order({ sort: 'price' })).toEqual(['shut', 'open'])
    expect(order({ sort: 'recommended', hoursAt: NIGHT + 8 * 3_600_000 })).toEqual(['shut', 'open'])
    expect(selectRecommended({ ...a, hoursAt: NIGHT + 8 * 3_600_000 })?.id).toBe('shut')
  })

  it('takes unknown hours for a maybe, not for a no', () => {
    expect(selectRecommended(zone(at('shut', 1.6, byDay), at('silent', 1.65)))?.id).toBe('silent')
  })

  it('still crowns one when the whole zone is closed', () => {
    expect(selectRecommended(zone(at('a', 1.7, byDay), at('b', 1.6, byDay)))?.id).toBe('b')
  })

  it('plans the route on the open station, and lists the closed one after it', () => {
    const stations = [
      { ...corridorStation('shut', 1.5, 100), hours: byDay },
      { ...corridorStation('open', 1.7, 105), hours: always },
    ]
    const a = selectRouteAnalysis(
      routeApp({ hoursAt: NIGHT, startTankPct: 30, routeState: readyState(stations) }),
    )
    expect(a.planStops.map((p) => p.station.id)).toEqual(['open'])
    expect(a.alternatives.map((s) => s.id)).toEqual(['shut'])
    expect(a.hoursAtArrivalById.shut.status.open).toBe(false)
  })

  describe('when the trip leaves later', () => {
    const stations = [
      { ...corridorStation('shut', 1.5, 100), hours: byDay },
      { ...corridorStation('open', 1.7, 105), hours: always },
    ]
    const leaving = (departAt: number | null, hoursAt = NIGHT) =>
      selectRouteAnalysis(
        routeApp({ hoursAt, departAt, startTankPct: 30, routeState: readyState(stations) }),
      )
    const MORNING = NIGHT + 6.5 * 3_600_000

    it('plans on the hours of that time, and arrives accordingly', () => {
      const a = leaving(MORNING)
      expect(a.planStops.map((p) => p.station.id)).toEqual(['shut'])
      expect(a.hoursAtArrivalById.shut.status.open).toBe(true)
      expect(a.hoursAtArrivalById.shut.at).toBeGreaterThan(MORNING)
      vi.useFakeTimers()
      vi.setSystemTime(NIGHT)
      const at = (departAt: number | null) => {
        const { arrival } = leaving(departAt)
        return arrival?.kind === 'withStops' ? arrival.at : NaN
      }
      // Same length, whichever pump: the two stand 5 km apart
      expect(Math.abs(at(MORNING) - at(null) - (MORNING - NIGHT))).toBeLessThan(10 * 60_000)
      vi.useRealTimers()
    })

    it('leaves now once that time has gone by', () => {
      expect(leaving(NIGHT - 3_600_000).planStops.map((p) => p.station.id)).toEqual(['open'])
      expect(selectDepartAt({ hoursAt: NIGHT, departAt: NIGHT })).toBeNull()
      expect(selectDepartAt({ hoursAt: NIGHT, departAt: MORNING })).toBe(MORNING)
    })

    it('still counts the age of a price from now', () => {
      const priced = (daysAgo: number) =>
        stations.map((s) => ({
          ...s,
          prices: {
            diesel: {
              value: s.id === 'shut' ? 1.5 : 1.7,
              updatedAt: new Date(NIGHT - daysAgo * 86_400_000).toISOString(),
            },
          },
        }))
      const ids = (daysAgo: number) =>
        selectRouteAnalysis(
          routeApp({
            hoursAt: NIGHT,
            departAt: MORNING + 3 * 86_400_000,
            startTankPct: 30,
            routeState: readyState([priced(daysAgo)[0], priced(0)[1]]),
          }),
        ).planStops.map((p) => p.station.id)
      expect(ids(29)).toEqual(['shut'])
      expect(ids(31)).toEqual(['open'])
    })
  })
})

// ── Gap of a station page ────────────────────────────────────────────────────
describe('priceGap', () => {
  const at = (id: string, price: number) => station({ id, prices: diesel(price) })
  const [a, b, c] = [at('a', 1.701), at('b', 1.704), at('c', 1.75)]
  const gap = (s: Station, set: Station[]) => priceGap(s, 'diesel', set, 0)

  it('compares displayed cents with the cheapest', () => {
    expect(gap(a, [a, b, c])).toBe(0)
    expect(gap(b, [a, b, c])).toBe(0)
    expect(gap(c, [a, b, c])).toBeCloseTo(0.05, 10)
  })

  it('says nothing for a station alone, or cheaper from outside the set', () => {
    expect(gap(a, [a])).toBeNull()
    expect(gap(a, [c])).toBeNull()
    expect(gap(c, [a])).toBeCloseTo(0.05, 10)
    expect(gap(station({ id: 'dry' }), [a])).toBeNull()
  })

  it('says nothing among stations held to one legal price', () => {
    const lu = (id: string) => station({ id, prices: { diesel: { value: 1.7, maximum: true } } })
    expect(gap(lu('x'), [lu('x'), lu('y')])).toBeNull()
    expect(gap(lu('x'), [lu('x'), lu('y'), c])).toBe(0)
  })

  it('compares E10 with the SP95 that stands in for it', () => {
    const fr = station({ id: 'fr-1', prices: { e10: { value: 1.75 } } })
    const es = station({ id: 'es-1', prices: { unleaded95: { value: 1.6 } } })
    expect(priceGap(fr, 'e10', [fr, es], 0)).toBeCloseTo(0.15, 10)
  })
})

// ── Old prices ───────────────────────────────────────────────────────────────
describe('old prices', () => {
  const NOW = Date.parse('2026-12-23T12:00:00Z')
  const priced = (id: string, km: number, value: number, days: number) =>
    station({
      id,
      ...north(km),
      prices: { diesel: { value, updatedAt: new Date(NOW - days * 86_400_000).toISOString() } },
    })
  const zone = (...stations: Station[]) =>
    app({
      hoursAt: NOW,
      stations: { status: 'ready', data: stations, activeSource: 'demo', refreshing: false },
    })

  it('win nothing over a fresher price, and stay listed', () => {
    const a = zone(priced('old', 1, 1.5, 8), priced('fresh', 1, 1.7, 1), priced('dear', 1, 1.9, 1))
    expect(selectRecommended(a)?.id).toBe('fresh')
    expect(selectPriceRange(a)).toEqual({ min: 1.7, max: 1.9 })
    expect(selectVisible(a)).toHaveLength(3)
    const old = selectVisible(a).find((s) => s.id === 'old')!
    expect(stationTier(a, old, selectPriceStats(a))).toBe('mid')
    expect(selectZoneTag(a, old)).toBeNull()
  })

  it('leave a lone fresh price with nothing to be compared with', () => {
    const a = zone(priced('old', 2, 1.5, 12), priced('fresh', 1, 1.7, 1))
    const fresh = selectVisible(a).find((s) => s.id === 'fresh')!
    expect(selectZoneTag(a, fresh)).toBeNull()
    const two = zone(priced('old', 2, 1.5, 12), priced('fresh', 1, 1.7, 1), priced('dear', 1, 1.9, 1))
    expect(selectZoneTag(two, selectVisible(two).find((s) => s.id === 'fresh')!)).toEqual({
      kind: 'cheapest',
    })
  })

  it('are crowned when there is nothing fresher', () => {
    const a = zone(priced('b', 1, 1.6, 40), priced('a', 1, 1.5, 8))
    expect(selectRecommended(a)?.id).toBe('a')
  })

  it('last longer for a fuel whose price rarely moves', () => {
    const e85 = (id: string, value: number, days: number) =>
      station({
        id,
        ...north(1),
        prices: { e85: { value, updatedAt: new Date(NOW - days * 86_400_000).toISOString() } },
      })
    const a = { ...zone(e85('still', 0.7, 20), e85('fresh', 0.8, 1)), fuel: 'e85' as const }
    expect(selectPriceRange(a)?.min).toBe(0.7)
  })

  it('gives a station page no gap to state', () => {
    const [old, fresh, dear] = [
      priced('old', 1, 1.5, 8),
      priced('fresh', 1, 1.7, 1),
      priced('dear', 1, 1.9, 1),
    ]
    expect(priceGap(old, 'diesel', [old, fresh, dear], NOW)).toBeNull()
    expect(priceGap(dear, 'diesel', [old, fresh, dear], NOW)).toBeCloseTo(0.2, 10)
  })

  it('are not the comparison of a station page either', () => {
    const [old, fresh] = [priced('old', 1, 1.5, 8), priced('fresh', 1, 1.8, 1)]
    // Only old prices around: like the card, the page has nothing to say
    expect(priceGap(fresh, 'diesel', [old, fresh], NOW)).toBeNull()
    expect(priceGap(fresh, 'diesel', [old], NOW)).toBeNull()
  })
})

describe('selectNearestOutside', () => {
  const zone = (over: Partial<AppStore>, ...stations: Station[]) =>
    app({
      radius: 2,
      stations: { status: 'ready', data: stations, activeSource: 'demo', refreshing: false },
      ...over,
    })
  const near = station({ id: 'near', ...north(3.2), prices: { e10: { value: 1.7 } } })
  const far = station({ id: 'far', ...north(9.5), prices: diesel(1.6), brand: 'Avia' })
  const out = station({ id: 'out', ...north(25.5), prices: diesel(1.5) })

  it('gives the nearest station selling the fuel, and the radius that reaches it', () => {
    const a = zone({}, out, far, near)
    expect(selectNearestOutside(a)).toMatchObject({ station: { id: 'far' }, radiusKm: 10 })
    expect(selectVisible({ ...a, radius: 10 }).map((s) => s.id)).toEqual(['far'])
  })

  it('gives nothing past the largest radius, or for a station the filters leave out', () => {
    expect(selectNearestOutside(zone({}, out))).toBeNull()
    expect(selectNearestOutside(zone({ brandSel: ['Esso'] }, far))).toBeNull()
    expect(selectNearestOutside(zone({}))).toBeNull()
  })
})
