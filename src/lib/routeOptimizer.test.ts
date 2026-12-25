import { describe, expect, it } from 'vitest'
import {
  FUEL_UNIT_LITRES,
  MIN_PURCHASE_LITRES,
  planRoute,
  planRouteOpenFirst,
  smallestStartTankPct,
  type OptimizerInput,
  type PlanQuality,
  type RouteStrategy,
  type TravelLeg,
} from './routeOptimizer'
import {
  REFUEL_STOP_MIN,
  RESERVE_FRACTION,
  VALUE_OF_TIME_CENTS_PER_MIN,
  legIsFeasible,
  litresForKm,
  speedConsumptionFactor,
  usableRangeKm,
} from './fuelEconomics'

// ── Fixture builder ──────────────────────────────────────────────────────────
// A synthetic straight-road world: driving between two corridor points costs
// the along-route km plus a perpendicular access hop per off-route endpoint.
// `patch` lets a test contradict the geometry — that is exactly what a real
// road matrix does (bridges, motorway exits, one-ways).
const MIN_PER_KM = 0.6 // 100 km/h cruise
const ACCESS_MIN_PER_KM = 1.5 // 40 km/h local roads
const ROAD_FACTOR = 1.3

interface SpecStation {
  id: string
  km: number
  price: number
  off?: number
}

interface Spec {
  routeKm: number
  stations: SpecStation[]
  startFuel: number
  minDestinationFuel?: number
  tank?: number
  cons?: number
  strategy?: RouteStrategy
  required?: string[]
  quality?: PlanQuality
  patch?: (legs: {
    direct: TravelLeg
    origin: Array<TravelLeg | null>
    destination: Array<TravelLeg | null>
    between: Array<Array<TravelLeg | null>>
  }) => void
}

function buildInput(spec: Spec): OptimizerInput {
  const access = (s: SpecStation) => (s.off ?? 0) * ROAD_FACTOR
  const leg = (along: number, extra: number): TravelLeg => ({
    distanceKm: along + extra,
    durationMin: along * MIN_PER_KM + extra * ACCESS_MIN_PER_KM,
  })
  const legs = {
    direct: { distanceKm: spec.routeKm, durationMin: spec.routeKm * MIN_PER_KM },
    origin: spec.stations.map((s) => leg(s.km, access(s))) as Array<TravelLeg | null>,
    destination: spec.stations.map((s) => leg(spec.routeKm - s.km, access(s))) as Array<
      TravelLeg | null
    >,
    between: spec.stations.map((a) =>
      spec.stations.map((b) => (b.km > a.km ? leg(b.km - a.km, access(a) + access(b)) : null)),
    ) as Array<Array<TravelLeg | null>>,
  }
  spec.patch?.(legs)
  return {
    stations: spec.stations.map((s) => ({
      id: s.id,
      positionKm: s.km,
      priceMilli: Math.round(s.price * 1000),
    })),
    direct: legs.direct,
    originLegs: legs.origin,
    destinationLegs: legs.destination,
    stationLegs: legs.between,
    tankLitres: spec.tank ?? 50,
    consumptionLitresPer100Km: spec.cons ?? 6.5,
    startFuelLitres: spec.startFuel,
    minDestinationFuelLitres: spec.minDestinationFuel,
    strategy: spec.strategy ?? 'balanced',
    requiredStationIds: spec.required,
    quality: spec.quality ?? 'routed',
  }
}

/** The three-way fixture: cheap-but-far-off A, fair on-corridor B, pricey on-route C */
const THREE_WAY: Spec = {
  routeKm: 300,
  startFuel: 10, // usable 123 km — a stop is mandatory
  stations: [
    { id: 'a-cheap-detour', km: 100, price: 1.5, off: 6 },
    { id: 'b-balanced', km: 110, price: 1.65, off: 0.8 },
    { id: 'c-on-route-pricey', km: 105, price: 1.9, off: 0 },
  ],
}

// ── 1. Direct route ──────────────────────────────────────────────────────────
describe('direct route', () => {
  it('returns a zero-stop plan when the tank already covers the trip', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 100,
        startFuel: 20,
        stations: [{ id: 's1', km: 50, price: 1.2 }],
      }),
    )
    expect(plan.status).toBe('direct')
    expect(plan.stops).toEqual([])
    expect(plan.totalPurchaseCostCents).toBe(0)
    expect(plan.extraDurationMin).toBe(0)
    expect(plan.destinationFuelLitres).toBeGreaterThan(12)
  })

  it('10. refuses a direct run that would eat into the safety reserve', () => {
    // 130 km burns 8.45 L: less than the 10 L on board, but more than the
    // 80 % the reserve allows — the optimizer must plan a stop instead.
    const plan = planRoute(
      buildInput({
        routeKm: 130,
        startFuel: 10,
        stations: [{ id: 's1', km: 60, price: 1.7 }],
      }),
    )
    expect(legIsFeasible(10, litresForKm(130, 6.5))).toBe(false)
    expect(plan.status).toBe('planned')
    expect(plan.stops.map((s) => s.stationId)).toEqual(['s1'])
    expect(plan.stops[0].purchasedLitres).toBeGreaterThan(0)
  })
})

// ── 2 & 11. Strategy objectives ──────────────────────────────────────────────
describe('strategies', () => {
  it('balanced: the cheapest sticker loses when its real road detour costs more time than it saves', () => {
    const plan = planRoute(buildInput({ ...THREE_WAY, strategy: 'balanced' }))
    expect(plan.status).toBe('planned')
    expect(plan.stops.map((s) => s.stationId)).toEqual(['b-balanced'])
  })

  describe('balanced and price: weigh a price on a full tank', () => {
    // 550 km on 70 % of a tank: 6 L to buy, two pumps side by side
    const trip = (cheap: number, over: Partial<Spec> = {}) =>
      planRoute(
        buildInput({
          routeKm: 550,
          startFuel: 35,
          minDestinationFuel: 5,
          strategy: 'balanced',
          stations: [
            { id: 'handy', km: 258, price: 1.97 },
            { id: 'cheap', km: 259, price: cheap, off: 1.2 },
          ],
          ...over,
        }),
      )
    const ids = (p: ReturnType<typeof planRoute>) => p.stops.map((s) => s.stationId)

    it('drives a few minutes to a pump much cheaper, however little the trip needs', () => {
      const plan = trip(1.8)
      expect(ids(plan)).toEqual(['cheap'])
      // The litres are those of the trip, and so is the amount
      expect(plan.stops[0].purchasedLitres).toBeLessThan(10)
      expect(plan.totalPurchaseCostCents).toBe(
        Math.round((plan.stops[0].purchasedLitres * 1800) / 10),
      )
    })

    it('does not for a few cents', () => {
      expect(ids(trip(1.95))).toEqual(['handy'])
    })

    it('price does for those few cents, detour not even for many', () => {
      expect(ids(trip(1.95, { strategy: 'price' }))).toEqual(['cheap'])
      expect(ids(trip(1.8, { strategy: 'detour' }))).toEqual(['handy'])
    })

    // Toulouse to Bordeaux as recorded on 24 December 2026, with the two pumps
    // the strategies hesitate between: the second burns half a litre more
    it('price never advises a dearer pump than balanced', () => {
      const pumps = (strategy: RouteStrategy) =>
        planRoute({
          stations: [
            { id: 'le-passage', positionKm: 109.8, priceMilli: 1809 },
            { id: 'samazan', positionKm: 163.2, priceMilli: 1790 },
          ],
          direct: { distanceKm: 245.1354, durationMin: 161.265 },
          originLegs: [
            { distanceKm: 110.9876, durationMin: 76.03 },
            { distanceKm: 164.9155, durationMin: 107.577 },
          ],
          destinationLegs: [
            { distanceKm: 136.4308, durationMin: 89.755 },
            { distanceKm: 84.1869, durationMin: 59.388 },
          ],
          stationLegs: [
            [null, { distanceKm: 56.2109, durationMin: 36.067 }],
            [null, null],
          ],
          tankLitres: 50,
          consumptionLitresPer100Km: 6.5,
          startFuelLitres: 15,
          minDestinationFuelLitres: 7.5,
          strategy,
          quality: 'routed',
        }).stops.map((s) => s.stationId)
      expect(pumps('balanced')).toEqual(['samazan'])
      expect(pumps('price')).toEqual(['samazan'])
    })

    it('still buys the least at a dear stop the trip cannot avoid', () => {
      const plan = trip(0, {
        routeKm: 400,
        startFuel: 15,
        stations: [
          { id: 'dear', km: 170, price: 2.0 },
          { id: 'cheap', km: 300, price: 1.2, off: 1 },
        ],
      })
      expect(ids(plan)).toEqual(['dear', 'cheap'])
      expect(plan.stops[0].purchasedLitres).toBeLessThan(plan.stops[1].purchasedLitres)
    })
  })

  it('price: minimizes actual spend — the bulk lands at the cheap pump', () => {
    const plan = planRoute(buildInput({ ...THREE_WAY, strategy: 'price' }))
    // Spend is the primary objective, stop count only a tie-breaker: a tiny
    // top-up at the next station shaves the reserve overcarry a long final
    // leg would force, so it beats the one-stop plan on money.
    expect(plan.stops[0].stationId).toBe('a-cheap-detour')
    expect(plan.stops[0].purchasedLitres).toBeGreaterThan(10)
    const others = planRoute(buildInput({ ...THREE_WAY, strategy: 'balanced' }))
    expect(plan.totalPurchaseCostCents).toBeLessThan(others.totalPurchaseCostCents)
  })

  it('no other strategy finds a trip cheaper than the price one, to the cent', () => {
    // Spend on a full tank, net of the fuel left, on the litres really burnt: the solver counts
    // in half litres, and what it rounds off must not decide between two pumps
    const spend = (input: OptimizerInput) => {
      const plan = planRoute(input)
      const bought = plan.stops.reduce((a, s) => a + s.purchasedLitres, 0)
      const left = input.startFuelLitres + bought - plan.fuelConsumedLitres
      const credit = Math.min(...input.stations.map((s) => s.priceMilli)) / 10
      const time = 2 * plan.totalDurationMin
      const halts = plan.stops.length * REFUEL_STOP_MIN * VALUE_OF_TIME_CENTS_PER_MIN
      // Each pump's gap over what a full tank holds beyond the litres to buy
      const toBuy =
        litresForKm(input.direct.distanceKm, input.consumptionLitresPer100Km) *
          speedConsumptionFactor((input.direct.distanceKm / input.direct.durationMin) * 60) -
        input.startFuelLitres
      const spare = Math.round((input.tankLitres - toBuy) * 2) / 2
      const gap = plan.stops.reduce((a, s) => a + spare * (s.priceMilli / 10 - credit), 0)
      return plan.totalPurchaseCostCents - credit * left + time + halts + gap
    }
    for (let i = 0; i < 40; i++) {
      const input = (strategy: RouteStrategy) =>
        buildInput({
          routeKm: 240 + i,
          startFuel: 12 + (i % 5),
          strategy,
          stations: [0, 1, 2, 3, 4].map((k) => ({
            id: `s${k}`,
            km: 30 + 30 * k + (i % 7),
            price: 1.6 + ((i * 7 + k * 5) % 11) / 50,
            off: (i + 2 * k) % 4,
          })),
        })
      const price = spend(input('price'))
      expect(price).toBeLessThanOrEqual(spend(input('balanced')) + 1)
      expect(price).toBeLessThanOrEqual(spend(input('detour')) + 1)
    }
  })

  it('detour: minimizes extra time, price only breaks ties', () => {
    const plan = planRoute(buildInput({ ...THREE_WAY, strategy: 'detour' }))
    expect(plan.stops.map((s) => s.stationId)).toEqual(['c-on-route-pricey'])
  })

  it('detour: a near-tie in time is settled on price, not on the tenth of a minute', () => {
    // Two stops, both essentially on the road, 24 seconds apart — and 40 ct/L
    // between them. A lexicographic « minutes, then price » objective could
    // never see the price: routed durations do not tie to the tenth of a
    // minute, so the 0,4-second-cheaper station won whatever it charged.
    const plan = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 10,
        strategy: 'detour',
        stations: [
          { id: 'a-hair-faster-costly', km: 100, price: 2.05, off: 0 },
          { id: 'b-hair-slower-cheap', km: 100.4, price: 1.65, off: 0 },
        ],
      }),
    )
    expect(plan.stops.map((s) => s.stationId)).toEqual(['b-hair-slower-cheap'])
  })

  it('detour: 4 minutes on a long trip do not cost 14 € of fuel', () => {
    // The shape seen on Toulouse → Lille: the « Least detour » plan arrived 4 min
    // earlier and 14,32 € dearer — 0,7 % of the duration for 12 % of the fuel
    // bill. Both stops are ON the road, so what the chip actually trades away is
    // a big discount, not a detour. This pins the value of time that allows it.
    const plan = planRoute(
      buildInput({
        routeKm: 500,
        startFuel: 7.5,
        strategy: 'detour',
        stations: [
          { id: 'a-on-route-dear', km: 80, price: 2.02, off: 0 },
          { id: 'b-on-route-cheap', km: 80, price: 1.72, off: 0 },
        ],
        // Reaching the cheap pump costs 4 minutes more — nothing else differs
        patch: (legs) => {
          legs.origin[1] = {
            distanceKm: legs.origin[1]!.distanceKm,
            durationMin: legs.origin[1]!.durationMin + 4,
          }
        },
      }),
    )
    expect(plan.stops[0].stationId).toBe('b-on-route-cheap')
  })

  it('detour: minutes still dominate — a big discount does not buy a real detour', () => {
    // Same 40 ct/L discount, now behind a 12 km access hop (~31 min there and
    // back). « Least detour » must refuse it: the chip promises minutes.
    const plan = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 10,
        strategy: 'detour',
        stations: [
          { id: 'a-on-route-costly', km: 100, price: 2.05, off: 0 },
          { id: 'b-far-cheap', km: 100.4, price: 1.65, off: 12 },
        ],
      }),
    )
    expect(plan.stops.map((s) => s.stationId)).toEqual(['a-on-route-costly'])
  })

  it('11. the three strategies produce three different valid plans on the same fixture', () => {
    const plans = (['price', 'detour', 'balanced'] as const).map((strategy) =>
      planRoute(buildInput({ ...THREE_WAY, strategy })),
    )
    const picks = plans.map((p) => p.stops.map((s) => s.stationId).join('+'))
    expect(new Set(picks).size).toBe(3)
    for (const p of plans) expect(p.status).toBe('planned')
  })
})

// ── 3. Road matrix contradicts geometric proximity ───────────────────────────
describe('routed vs geometric legs', () => {
  const spec: Spec = {
    routeKm: 300,
    startFuel: 10,
    strategy: 'balanced',
    stations: [
      // 500 m from the polyline… but the only exit is 15 km further on
      { id: 'x-near-polyline', km: 100, price: 1.6, off: 0.5 },
      { id: 'y-honest', km: 102, price: 1.62, off: 2 },
    ],
  }

  it('prefers the geometrically-near station on estimated legs', () => {
    expect(planRoute(buildInput(spec)).stops.map((s) => s.stationId)).toEqual(['x-near-polyline'])
  })

  it('uses the routed detour once the matrix reveals the motorway exit', () => {
    const plan = planRoute(
      buildInput({
        ...spec,
        patch: (legs) => {
          const long = (l: TravelLeg | null): TravelLeg | null =>
            l && { distanceKm: l.distanceKm + 15, durationMin: l.durationMin + 12 }
          legs.origin[0] = long(legs.origin[0])
          legs.destination[0] = long(legs.destination[0])
          legs.between[0] = legs.between[0].map(long)
        },
      }),
    )
    expect(plan.stops.map((s) => s.stationId)).toEqual(['y-honest'])
  })
})

// ── 4 & 5. Reachability ──────────────────────────────────────────────────────
describe('reachability', () => {
  it('4. an unreachable globally-cheapest station yields to a reachable pricier one', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 5, // usable 61.5 km
        strategy: 'price',
        stations: [
          { id: 'reachable-pricey', km: 50, price: 1.85 },
          { id: 'cheapest-too-far', km: 200, price: 1.4 },
        ],
      }),
    )
    expect(plan.status).toBe('planned')
    expect(plan.stops[0].stationId).toBe('reachable-pricey')
  })

  it('finds the smallest departure tank the trip works with, by steps of 5 %', () => {
    const input = (km: number) =>
      buildInput({ routeKm: 1500, startFuel: 5, tank: 50, stations: [{ id: 'only', km, price: 1.5 }] })
    const reachable = { ...input(100), destinationLegs: [{ distanceKm: 200, durationMin: 120 }] }
    const pct = smallestStartTankPct(reachable, 12, planRoute)!
    const at = (p: number) => planRoute({ ...reachable, startFuelLitres: (50 * p) / 100 }).status
    expect(pct % 5).toBe(0)
    expect(at(pct)).toBe('planned')
    expect(at(pct - 5)).toBe('infeasible')
    // Out of reach of a full tank, whatever it leaves with
    expect(smallestStartTankPct(input(1200), 12, planRoute)).toBeNull()
  })

  it('5. no station before the dry point → infeasible with diagnostics', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 5,
        stations: [{ id: 'too-far', km: 100, price: 1.5 }],
      }),
    )
    expect(plan.status).toBe('infeasible')
    expect(plan.diagnostics).toMatchObject({ noStationInRange: true })
    // The fixture cruises at 100 km/h, so the reach carries the same uplift as the legs
    expect(plan.diagnostics!.furthestReachableKm).toBeCloseTo(
      usableRangeKm(5, 6.5) / speedConsumptionFactor(100),
      1,
    )
    expect(plan.stops).toEqual([])
  })

  it('a top-up smaller than the forecourt minimum is allowed when it fills the tank', () => {
    // Full tank at departure, 650 km to go: the direct run is ~20 km past the
    // safe range, and the only station sits 30 km in — where the car is still
    // within 2 L of full. Filling back up there is what makes the trip safe.
    const plan = planRoute(
      buildInput({
        routeKm: 650,
        startFuel: 50,
        cons: 6,
        stations: [{ id: 'early', km: 30, price: 1.7 }],
      }),
    )
    expect(plan.status).toBe('planned')
    expect(plan.stops.map((s) => s.stationId)).toEqual(['early'])
    expect(plan.stops[0].purchasedLitres).toBeLessThan(MIN_PURCHASE_LITRES)
    expect(plan.stops[0].departureFuelLitres).toBe(50)
  })

  it('that small top-up stands only when no plan buys the minimum at each stop', () => {
    // The trip above, with a dearer pump half way: 2 L at the first one would
    // cost less, but nobody halts for 2 L
    for (const strategy of ['price', 'balanced', 'detour'] as const) {
      const plan = planRoute(
        buildInput({
          routeKm: 650,
          startFuel: 50,
          cons: 6,
          strategy,
          stations: [
            { id: 'early', km: 30, price: 1.7 },
            { id: 'half-way', km: 330, price: 1.8 },
          ],
        }),
      )
      expect(plan.stops.map((s) => s.stationId), strategy).toEqual(['half-way'])
      expect(plan.stops[0].purchasedLitres, strategy).toBeGreaterThanOrEqual(MIN_PURCHASE_LITRES)
    }
  })

  it('the reported reach uses the motorway factor and stops at the destination', () => {
    const at = (kmh: number) => (legs: Parameters<NonNullable<Spec['patch']>>[0]) => {
      const fast = (l: TravelLeg | null): TravelLeg | null =>
        l && { distanceKm: l.distanceKm, durationMin: (l.distanceKm / kmh) * 60 }
      legs.direct = fast(legs.direct)!
      legs.origin = legs.origin.map(fast)
      legs.destination = legs.destination.map(fast)
      legs.between = legs.between.map((row) => row.map(fast))
    }
    // 20 L at 6 L/100 km is 267 km on paper, but 225 km at 120 km/h: the
    // station at km 240 is out of reach, and the diagnostics must not claim
    // a reach that would include it.
    const plan = planRoute(
      buildInput({
        routeKm: 600,
        startFuel: 20,
        cons: 6,
        stations: [{ id: 'just-too-far', km: 240, price: 1.7 }],
        patch: at(120),
      }),
    )
    expect(plan.status).toBe('infeasible')
    expect(plan.diagnostics).toMatchObject({ noStationInRange: true })
    expect(plan.diagnostics!.furthestReachableKm).toBeCloseTo(
      usableRangeKm(20, 6) / speedConsumptionFactor(120),
      1,
    )
    expect(plan.diagnostics!.furthestReachableKm).toBeLessThan(240)

    // Stranded at a station whose full-tank reach would overshoot the
    // destination: the gap to a pinned stop is a missing leg, not a fuel
    // wall, and the reach is capped at the route length.
    const capped = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 10,
        stations: [
          { id: 'first', km: 100, price: 1.6 },
          { id: 'pinned', km: 200, price: 1.5 },
        ],
        required: ['pinned'],
        patch: (legs) => {
          legs.origin[1] = null
          legs.between[0][1] = null
        },
      }),
    )
    expect(capped.status).toBe('infeasible')
    expect(capped.diagnostics!.furthestReachableKm).toBe(300)
  })

  it('a reachable station that cannot connect onwards → infeasible, told how far it gets', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 800,
        startFuel: 10,
        tank: 20, // full tank usable ≈ 246 km — the 400 km gap is a wall
        stations: [
          { id: 'first', km: 100, price: 1.6 },
          { id: 'after-the-gap', km: 700, price: 1.5 },
        ],
      }),
    )
    expect(plan.status).toBe('infeasible')
    expect(plan.diagnostics?.noStationInRange).toBe(false)
    // 100 km to the station, then a full tank
    expect(plan.diagnostics?.furthestReachableKm).toMatchInlineSnapshot(`331.7`)
  })
})

// ── 6. Multi-stop ────────────────────────────────────────────────────────────
describe('multi-stop plans', () => {
  it('chains two stops when no single stop can cover the route', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 400,
        startFuel: 10,
        tank: 20, // usable full-tank range ≈ 246 km
        strategy: 'balanced',
        stations: [
          { id: 'early', km: 100, price: 1.7 },
          { id: 'late', km: 300, price: 1.68 },
        ],
      }),
    )
    expect(plan.status).toBe('planned')
    expect(plan.stops.map((s) => s.stationId)).toEqual(['early', 'late'])
    // In driving order, with coherent arrival clocks
    expect(plan.stops[0].arrivalAtMinute).toBeLessThan(plan.stops[1].arrivalAtMinute)
  })
})

// ── 7. Partial purchase ──────────────────────────────────────────────────────
describe('partial purchases', () => {
  it('buys just enough at an expensive forced stop to reach a cheaper one', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 280,
        startFuel: 7, // barely covers the first 70 km — the expensive stop is unavoidable
        strategy: 'price',
        stations: [
          { id: 'expensive-early', km: 70, price: 2.0 },
          { id: 'cheap-later', km: 140, price: 1.6 },
        ],
      }),
    )
    expect(plan.stops.map((s) => s.stationId)).toEqual(['expensive-early', 'cheap-later'])
    const [early, later] = plan.stops
    // Enough for the 70 km hop (4.55 L / reserve ⇒ ~5.7 L on board), not a full tank
    expect(early.departureFuelLitres).toBeLessThan(8)
    expect(early.purchasedLitres).toBeLessThan(7)
    // The bulk is bought at the cheap pump
    expect(later.purchasedLitres).toBeGreaterThan(early.purchasedLitres)
    // …and the totals stay integer cents derived from litres × price
    expect(early.purchaseCostCents).toBe(Math.round(early.purchasedLitres * 2000) / 10)
  })
})

// ── 8. Detour fuel ───────────────────────────────────────────────────────────
describe('detour fuel', () => {
  it('extra road km increase consumption and the litres purchased', () => {
    const base: Spec = {
      routeKm: 300,
      startFuel: 10,
      strategy: 'price',
      stations: [{ id: 'only', km: 100, price: 1.7, off: 0 }],
    }
    const onRoute = planRoute(buildInput(base))
    const offRoute = planRoute(
      buildInput({ ...base, stations: [{ id: 'only', km: 100, price: 1.7, off: 6 }] }),
    )
    expect(offRoute.fuelConsumedLitres).toBeGreaterThan(onRoute.fuelConsumedLitres)
    expect(offRoute.stops[0].purchasedLitres).toBeGreaterThan(onRoute.stops[0].purchasedLitres)
    expect(offRoute.extraDistanceKm).toBeGreaterThan(onRoute.extraDistanceKm)
  })
})

// ── 9 & 10. Physical invariants ──────────────────────────────────────────────
describe('physical invariants', () => {
  const plans = (['price', 'detour', 'balanced'] as const).map((strategy) =>
    planRoute(
      buildInput({
        routeKm: 500,
        startFuel: 8,
        tank: 30,
        strategy,
        stations: [
          { id: 's1', km: 60, price: 1.9, off: 1 },
          { id: 's2', km: 180, price: 1.55, off: 4 },
          { id: 's3', km: 210, price: 1.75 },
          { id: 's4', km: 380, price: 1.62, off: 2 },
        ],
      }),
    ),
  )

  it('9. no state ever exceeds the tank capacity', () => {
    for (const plan of plans) {
      for (const stop of plan.stops) {
        expect(stop.departureFuelLitres).toBeLessThanOrEqual(30 + 1e-9)
        expect(stop.arrivalFuelLitres).toBeGreaterThanOrEqual(0)
        expect(stop.departureFuelLitres).toBeCloseTo(
          stop.arrivalFuelLitres + stop.purchasedLitres,
          10,
        )
      }
      expect(plan.destinationFuelLitres).toBeGreaterThanOrEqual(0)
    }
  })

  it('10. every travelled leg honours the safety reserve', () => {
    // Reserve invariant, checked through the reported fuel states: each stop
    // is reached with at least RESERVE_FRACTION of its leg's departure fuel.
    for (const plan of plans) {
      let departure = 8
      for (const stop of plan.stops) {
        expect(stop.arrivalFuelLitres).toBeGreaterThanOrEqual(
          departure * RESERVE_FRACTION - FUEL_UNIT_LITRES,
        )
        departure = stop.departureFuelLitres
      }
    }
  })
})

// ── 12. Determinism ──────────────────────────────────────────────────────────
describe('determinism', () => {
  it('repeated runs and shuffled inputs return exactly the same plan', () => {
    const spec: Spec = {
      routeKm: 420,
      startFuel: 9,
      strategy: 'balanced',
      stations: [
        { id: 'n2', km: 90, price: 1.7 },
        { id: 'n1', km: 90, price: 1.7 }, // exact tie — id order must decide
        { id: 'n3', km: 250, price: 1.66, off: 1 },
        { id: 'n4', km: 340, price: 1.72 },
      ],
    }
    const a = planRoute(buildInput(spec))
    const b = planRoute(buildInput(spec))
    const shuffled = planRoute(
      buildInput({ ...spec, stations: [...spec.stations].reverse() }),
    )
    expect(b).toEqual(a)
    expect(shuffled.stops.map((s) => s.stationId)).toEqual(a.stops.map((s) => s.stationId))
    expect(shuffled.totalPurchaseCostCents).toBe(a.totalPurchaseCostCents)
    // The tie between the twin stations lands on the lower id, every time
    expect(a.stops[0].stationId).toBe('n1')
  })
})

// ── Residual fuel value & stop cost (the 0.5 L micro-stop regression) ────────
describe('no absurd micro-stops', () => {
  // Regression shaped like a real Toulouse → Lille run: 896 km, 35 L on
  // board, a fair station a third in and an expensive one near the end. The
  // solver used to add a 0.5 L stop at the expensive pump purely to shave
  // the reserve overcarry of the long final leg — because it valued arrival
  // fuel at zero. The residual credit and the price strategy's stop cost
  // must keep the plan at one honest fill.
  const spec: Spec = {
    routeKm: 896,
    startFuel: 35,
    stations: [
      { id: 'fair-mid-route', km: 371, price: 1.99, off: 1 },
      { id: 'expensive-late', km: 804, price: 2.1, off: 0 },
    ],
  }

  it.each(['price', 'balanced', 'detour'] as const)(
    '%s: one fill, no 0.5 L top-up at the expensive pump',
    (strategy) => {
      const plan = planRoute(buildInput({ ...spec, strategy }))
      expect(plan.stops.map((s) => s.stationId)).toEqual(['fair-mid-route'])
      expect(plan.stops[0].purchasedLitres).toBeGreaterThan(20)
    },
  )

  it('fuel left at destination is an asset, not a reason to stop again', () => {
    const plan = planRoute(buildInput({ ...spec, strategy: 'price' }))
    // The single fill honours the reserve of the 525 km final leg, so the
    // vehicle arrives with a real margin instead of planned-empty.
    expect(plan.destinationFuelLitres).toBeGreaterThan(5)
  })

  it('never plans a purchase below the forecourt minimum', () => {
    // A route just past the no-stop range: the required top-up is tiny on
    // paper (the tank already nearly covers it), but no pump sells 0.5 L —
    // the stop must buy at least MIN_PURCHASE_LITRES.
    const plan = planRoute(
      buildInput({
        routeKm: 130,
        startFuel: 10,
        stations: [{ id: 's1', km: 60, price: 1.7 }],
      }),
    )
    expect(plan.status).toBe('planned')
    for (const stop of plan.stops) {
      expect(stop.purchasedLitres).toBeGreaterThanOrEqual(MIN_PURCHASE_LITRES)
    }
  })
})

// ── Speed-aware consumption ──────────────────────────────────────────────────
describe('motorway consumption uplift', () => {
  it('a leg cruised at motorway pace burns more and forces bigger purchases', () => {
    const base: Spec = {
      routeKm: 300,
      startFuel: 12,
      strategy: 'price',
      stations: [{ id: 'only', km: 100, price: 1.7 }],
    }
    const mixed = planRoute(buildInput(base)) // fixture cruise ≈ 100 km/h
    const motorway = planRoute(
      buildInput({
        ...base,
        patch: (legs) => {
          // Same km, driven faster: 130 km/h everywhere
          const fast = (l: TravelLeg | null): TravelLeg | null =>
            l && { distanceKm: l.distanceKm, durationMin: (l.distanceKm / 130) * 60 }
          legs.direct = fast(legs.direct)!
          legs.origin = legs.origin.map(fast)
          legs.destination = legs.destination.map(fast)
          legs.between = legs.between.map((row) => row.map(fast))
        },
      }),
    )
    expect(motorway.fuelConsumedLitres).toBeGreaterThan(mixed.fuelConsumedLitres)
    expect(motorway.stops[0].purchasedLitres).toBeGreaterThanOrEqual(
      mixed.stops[0].purchasedLitres,
    )
  })

  it('slow local access hops stay at the configured mixed average', () => {
    // 40 km/h access → factor 1: the uplift only targets sustained high speed
    expect(speedConsumptionFactor(40)).toBe(1)
    expect(speedConsumptionFactor(90)).toBe(1)
    expect(speedConsumptionFactor(110)).toBeCloseTo(1.125, 10)
    expect(speedConsumptionFactor(130)).toBeCloseTo(1.25, 10)
    expect(speedConsumptionFactor(180)).toBeCloseTo(1.25, 10)
  })
})

// ── 14. Estimated quality flows through ──────────────────────────────────────
describe('estimated fallback', () => {
  it('a plan built on geometric legs is marked estimated', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 10,
        quality: 'estimated',
        stations: [{ id: 's1', km: 100, price: 1.7 }],
      }),
    )
    expect(plan.quality).toBe('estimated')
    expect(plan.status).toBe('planned')
  })
})

// ── Required (user-picked) stops ─────────────────────────────────────────────
describe('required stops', () => {
  it('constrains the plan through a user-picked station and recomputes quantities', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 10,
        strategy: 'balanced',
        required: ['c-on-route-pricey'],
        stations: THREE_WAY.stations,
      }),
    )
    expect(plan.stops.some((s) => s.stationId === 'c-on-route-pricey')).toBe(true)
  })

  // 550 km on 70 % of a tank, 5 L asked for on arrival: one stop is enough
  const long = (required: string[], strategy: RouteStrategy, over: Partial<Spec> = {}) =>
    planRoute(
      buildInput({
        routeKm: 550,
        startFuel: 35,
        minDestinationFuel: 5,
        strategy,
        required,
        stations: [
          { id: 'cheapest', km: 110, price: 1.6, off: 1 },
          { id: 'handy', km: 200, price: 1.7 },
          { id: 'dear', km: 260, price: 1.95, off: 2 },
          { id: 'past-range', km: 540, price: 1.8 },
        ],
        ...over,
      }),
    )
  const ids = (p: ReturnType<typeof planRoute>) => p.stops.map((s) => s.stationId)
  const STRATEGIES = ['balanced', 'price', 'detour'] as const

  it.each(STRATEGIES)('%s: a pick that is enough takes the place of the advised stop', (mode) => {
    expect(ids(long([], mode))).not.toContain('dear')
    const plan = long(['dear'], mode)
    expect(ids(plan)).toEqual(['dear'])
    expect(plan.stops[0].purchasedLitres).toBeGreaterThan(0)
    // What puts it alone never reaches the figures on screen
    expect(plan.totalPurchaseCostCents).toBe(plan.stops[0].purchaseCostCents)
  })

  it.each(STRATEGIES)('%s: a pick past the range keeps the one stop it needs before it', (mode) => {
    const plan = long(['past-range'], mode, { startFuel: 25 })
    expect(plan.status).toBe('planned')
    expect(plan.stops).toHaveLength(2)
    expect(ids(plan)[1]).toBe('past-range')
  })

  it.each(STRATEGIES)('%s: a pick too early to be enough keeps the fewest others', (mode) => {
    const plan = long(['early'], mode, {
      routeKm: 900,
      stations: [
        { id: 'early', km: 20, price: 1.7 },
        { id: 'a', km: 300, price: 1.75 },
        { id: 'b', km: 500, price: 1.6 },
        { id: 'c', km: 700, price: 1.5 },
      ],
    })
    expect(plan.status).toBe('planned')
    expect(plan.stops).toHaveLength(2)
    expect(ids(plan)[0]).toBe('early')
  })

  it.each(STRATEGIES)('%s: two picks give two stops', (mode) => {
    expect(ids(long(['handy', 'dear'], mode))).toEqual(['handy', 'dear'])
  })

  it('rejects a manual sequence the tank cannot honour', () => {
    const plan = planRoute(
      buildInput({
        routeKm: 300,
        startFuel: 5, // usable 61.5 km — km 100 is beyond reach
        required: ['too-far'],
        stations: [
          { id: 'reachable', km: 40, price: 1.6 },
          { id: 'too-far', km: 100, price: 1.5 },
        ],
        patch: (legs) => {
          // The reachable station cannot bridge to the required one either
          // (900 km burns 58.5 L — beyond what a 50 L tank may safely spend)
          legs.between[0][1] = { distanceKm: 900, durationMin: 540 }
        },
      }),
    )
    expect(plan.status).toBe('infeasible')
    expect(plan.diagnostics?.unreachableRequiredStationId).toBe('too-far')
  })
})

// ── Solver budget ────────────────────────────────────────────────────────────
describe('solver budget', () => {
  it('stays comfortably interactive at the matrix cap (30 stations × 200 fuel units)', () => {
    const stations: SpecStation[] = Array.from({ length: 30 }, (_, i) => ({
      id: `s${String(i).padStart(2, '0')}`,
      km: 20 + i * 30,
      price: 1.5 + ((i * 7) % 40) / 100,
      off: (i * 3) % 5,
    }))
    const input = buildInput({
      routeKm: 950,
      startFuel: 12,
      tank: 100, // 200 fuel units
      strategy: 'balanced',
      stations,
    })
    const t0 = performance.now()
    const plan = planRoute(input)
    const elapsed = performance.now() - t0
    expect(plan.status).toBe('planned')
    // Generous CI margin; interactive use sits far below this.
    expect(elapsed).toBeLessThan(500)
  })
})

describe('arrival floor', () => {
  // 100 km burns 6.5 L: 20 L on board arrive with 13.5 L, no stop needed
  const SHORT: Spec = {
    routeKm: 100,
    startFuel: 20,
    stations: [{ id: 's1', km: 50, price: 1.2 }],
  }

  it('leaves a plan alone when it already arrives above the floor', () => {
    const plan = planRoute(buildInput({ ...SHORT, minDestinationFuel: 10 }))
    expect(plan.status).toBe('direct')
    expect(plan.destinationFuelLitres).toBeGreaterThanOrEqual(10)
  })

  it('plans a stop the range alone did not need, to arrive with the fuel asked for', () => {
    const plan = planRoute(buildInput({ ...SHORT, minDestinationFuel: 25 }))
    expect(plan.status).toBe('planned')
    expect(plan.stops.map((s) => s.stationId)).toEqual(['s1'])
    expect(plan.destinationFuelLitres).toBeGreaterThanOrEqual(25)
    // …and not a litre more than the floor needs at the only pump there is
    expect(plan.destinationFuelLitres).toBeLessThan(26)
  })

  it('buys more at the stops the trip needed anyway', () => {
    const free = planRoute(buildInput(THREE_WAY))
    const kept = planRoute(buildInput({ ...THREE_WAY, minDestinationFuel: 20 }))
    expect(kept.status).toBe('planned')
    expect(kept.destinationFuelLitres).toBeGreaterThanOrEqual(20)
    expect(kept.totalPurchaseCostCents).toBeGreaterThan(free.totalPurchaseCostCents)
  })

  it('a floor no station can deliver is its own diagnosis, not a range problem', () => {
    // The only pump is 400 km (≈ 26 L) before the destination: a full 50 L
    // tank cannot arrive with 40 L.
    const plan = planRoute(
      buildInput({
        routeKm: 450,
        startFuel: 45,
        stations: [{ id: 's1', km: 50, price: 1.2 }],
        minDestinationFuel: 40,
      }),
    )
    expect(plan.status).toBe('infeasible')
    expect(plan.diagnostics?.arrivalFloorUnmet).toBe(true)
  })

  it('a trip short of range stays a range problem whatever the floor', () => {
    const plan = planRoute(
      buildInput({ routeKm: 300, startFuel: 5, stations: [], minDestinationFuel: 10 }),
    )
    expect(plan.status).toBe('infeasible')
    expect(plan.diagnostics?.arrivalFloorUnmet).toBeUndefined()
  })
})

describe('planRouteOpenFirst', () => {
  // 600 km on a third of a tank: one stop at least, before KM ~200
  const trip = (stations: SpecStation[], over: Partial<Spec> = {}) =>
    buildInput({ routeKm: 600, startFuel: 18, tank: 60, cons: 6, stations, ...over })
  const ids = (p: ReturnType<typeof planRoute>) => p.stops.map((s) => s.stationId)

  it('stops at the open station rather than at the cheaper closed one', () => {
    const input = trip([
      { id: 'closed', km: 100, price: 1.5 },
      { id: 'open', km: 110, price: 1.7 },
    ])
    expect(ids(planRoute(input))).toEqual(['closed'])
    expect(ids(planRouteOpenFirst(input, (id) => id === 'closed'))).toEqual(['open'])
  })

  it('still answers when only a closed station makes the trip', () => {
    const input = trip([
      { id: 'closed', km: 100, price: 1.5 },
      { id: 'too-far', km: 550, price: 1.5 },
    ])
    const plan = planRouteOpenFirst(input, (id) => id === 'closed')
    expect(plan.status).toBe('planned')
    expect(ids(plan)).toEqual(['closed'])
    // The cost that holds it back never reaches the figures on screen
    expect(plan.totalPurchaseCostCents).toBe(planRoute(input).totalPurchaseCostCents)
  })

  it('reads the hours at the time the stops before leave for that one', () => {
    // 'b' is open for a straight drive (300 min), and shut by the time the
    // first stop is made
    const input = trip(
      [
        { id: 'a', km: 100, price: 1.9 },
        { id: 'b', km: 500, price: 1.4 },
        { id: 'c', km: 510, price: 1.6 },
      ],
      { routeKm: 1000 },
    )
    const closesAt = (id: string, minute: number) => id === 'b' && minute > 301
    expect(ids(planRoute(input))).toEqual(['a', 'b'])
    expect(ids(planRouteOpenFirst(input, closesAt))).toEqual(['a', 'c'])
  })

  it('keeps a stop the user picked, closed or not', () => {
    const input = trip(
      [
        { id: 'picked', km: 100, price: 1.5 },
        { id: 'open', km: 110, price: 1.7 },
      ],
      { required: ['picked'] },
    )
    expect(ids(planRouteOpenFirst(input, (id) => id === 'picked'))).toContain('picked')
  })

  it('adds two open stops to a pick rather than a closed one', () => {
    const input = trip(
      [
        { id: 'picked', km: 50, price: 1.7 },
        { id: 'open-1', km: 300, price: 1.7 },
        { id: 'closed', km: 650, price: 1.7 },
        { id: 'open-2', km: 900, price: 1.7 },
      ],
      { routeKm: 1400, required: ['picked'] },
    )
    expect(ids(planRoute(input))).toEqual(['picked', 'closed'])
    expect(ids(planRouteOpenFirst(input, (id) => id === 'closed'))).toEqual([
      'picked',
      'open-1',
      'open-2',
    ])
  })

  it('holds the fewest closed stops when everything is closed', () => {
    const stations = Array.from({ length: 30 }, (_, i) => ({
      id: `s${String(i).padStart(2, '0')}`,
      km: 40 + i * 30,
      price: 1.5 + ((i * 7) % 30) / 100,
    }))
    const input = trip(stations, { routeKm: 950 })
    const plan = planRouteOpenFirst(input, () => true)
    expect(plan.status).toBe('planned')
    // Two stops cost less, one leaves less to chance
    expect(planRoute(input).stops).toHaveLength(2)
    expect(plan.stops).toHaveLength(1)
  })
})
