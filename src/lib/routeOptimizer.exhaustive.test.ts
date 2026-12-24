// The solver against an exhaustive search written apart from it, on small
// random trips: up to three stations and a small tank, where every sequence of
// stops and every quantity can be tried.
import { expect, it } from 'vitest'
import {
  FUEL_UNIT_LITRES,
  MIN_PURCHASE_LITRES,
  planRoute,
  type OptimizerInput,
  type RoutePlan,
  type RouteStrategy,
  type TravelLeg,
} from './routeOptimizer'
import {
  REFUEL_STOP_MIN,
  RESERVE_FRACTION,
  VALUE_OF_TIME_CENTS_PER_MIN,
  litresForKm,
  speedConsumptionFactor,
} from './fuelEconomics'

const CASES = 1_500
const STRATEGIES = ['price', 'balanced', 'detour'] as const
/** Cents per minute each strategy charges */
const TIME_VALUE: Record<RouteStrategy, number> = { price: 2, balanced: 35, detour: 150 }
/** What one stop costs on top, in 1/20 cent */
const stopCost = (strategy: RouteStrategy) =>
  strategy === 'price' ? REFUEL_STOP_MIN * VALUE_OF_TIME_CENTS_PER_MIN * 20 : 0

/** On a trip with a picked station, what each other stop costs: more than any trip here */
const UNPICKED = 10_000_000
/** What a purchase under the forecourt minimum costs: more than any trip here, less than such a stop */
const SMALL_FILL = 500_000

/** Repeatable numbers in [0, 1) */
function randomFrom(seed: number): () => number {
  let state = seed
  return () => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff
    return state / 0x80000000
  }
}

interface Stop {
  id: string
  litres: number
}

/**
 * Lowest cost of the trip in 1/20 cent, or null when nothing gets there.
 * With `only`, the cost of these very stops.
 */
function cheapest(
  input: OptimizerInput,
  only?: readonly Stop[],
  centsPerMinute = TIME_VALUE[input.strategy],
): number | null {
  const units = (litres: number) => litres / FUEL_UNIT_LITRES
  const tank = Math.round(units(input.tankLitres))
  const start = Math.min(tank, Math.floor(units(input.startFuelLitres) + 1e-9))
  const floor = Math.ceil(units(input.minDestinationFuelLitres ?? 0) - 1e-9)
  const smallest = Math.round(units(MIN_PURCHASE_LITRES))
  const speed = (input.direct.distanceKm / input.direct.durationMin) * 60
  const perLeg = speedConsumptionFactor(speed)
  const credit = Math.min(...input.stations.map((s) => s.priceMilli))
  // What a full tank holds beyond the litres the trip has to buy
  const tripLitres = litresForKm(input.direct.distanceKm, input.consumptionLitresPer100Km) * perLeg
  const toBuy = units(tripLitres + (input.minDestinationFuelLitres ?? 0)) - start
  const spare =
    input.strategy !== 'detour' ? Math.max(0, Math.round(tank - Math.max(0, toBuy))) : 0
  const required = new Set(input.requiredStationIds)
  const { stations, strategy } = input
  let best: number | null = null

  /** Units left after `leg`, and what the fuel lost in rounding them down is
   *  worth. Null when the leg eats into the reserve. */
  const after = (fuel: number, leg: TravelLeg | null): { left: number; lost: number } | null => {
    if (!leg) return null
    const litres = litresForKm(leg.distanceKm, input.consumptionLitresPer100Km) * perLeg
    if (litres > fuel * FUEL_UNIT_LITRES * (1 - RESERVE_FRACTION) + 1e-7) return null
    const exact = fuel - units(litres)
    const left = Math.max(0, Math.floor(exact + 1e-9))
    return { left, lost: Math.round(Math.max(0, exact - left) * credit) }
  }

  // Stations are in the order of the road. `at` is the last one stopped at,
  // -1 at the departure; `minutes` counts tenths.
  const leave = (at: number, fuel: number, money: number, minutes: number, stops: number) => {
    if (!stations.slice(at + 1).some((s) => required.has(s.id)) && (!only || stops === only.length)) {
      const leg = at < 0 ? input.direct : input.destinationLegs[at]
      const end = after(fuel, leg)
      if (leg && end && end.left >= floor) {
        const time = minutes + Math.round(leg.durationMin * 10)
        const cost = money - end.lost - credit * end.left + 2 * centsPerMinute * time
        if (best == null || cost < best) best = cost
      }
    }
    for (let next = at + 1; next < stations.length; next++) {
      const station = stations[next]
      const leg = at < 0 ? input.originLegs[next] : input.stationLegs[at][next]
      const reached = after(fuel, leg)
      if (leg && reached && (!only || only[stops]?.id === station.id)) {
        const { left, lost } = reached
        const time = minutes + Math.round(leg.durationMin * 10) + REFUEL_STOP_MIN * 10
        for (let bought = required.has(station.id) ? 0 : 1; left + bought <= tank; bought++) {
          if (bought > 0 && bought < smallest && left + bought !== tank) continue
          if (only && bought !== units(only[stops].litres)) continue
          leave(
            next,
            left + bought,
            money -
              lost +
              stopCost(strategy) +
              spare * (station.priceMilli - credit) +
              (required.size && !required.has(station.id) ? UNPICKED : 0) +
              (bought > 0 && bought < smallest ? SMALL_FILL : 0) +
              bought * station.priceMilli,
            time,
            stops + 1,
          )
        }
      }
      if (required.has(station.id)) break
    }
  }
  leave(-1, start, 0, 0, 0)
  return best
}

function randomTrip(random: () => number, strategy: RouteStrategy): OptimizerInput {
  const tripKm = 80 + random() * 250
  const count = 1 + Math.floor(random() * 3)
  const at = Array.from({ length: count }, () => random() * tripKm).sort((a, b) => a - b)
  const aside = at.map(() => random() * 8)
  const leg = (km: number, asideKm: number): TravelLeg => ({
    distanceKm: km + asideKm,
    durationMin: km * 0.6 + asideKm * 1.5,
  })
  const tankLitres = 12 + Math.floor(random() * 12)
  return {
    stations: at.map((positionKm, i) => ({
      id: `s${i}`,
      positionKm,
      priceMilli: 1_500 + Math.floor(random() * 500),
    })),
    direct: leg(tripKm, 0),
    originLegs: at.map((km, i) => leg(km, aside[i])),
    destinationLegs: at.map((km, i) => leg(tripKm - km, aside[i])),
    stationLegs: at.map((from, i) =>
      at.map((to, j) => (j > i ? leg(to - from, aside[i] + aside[j]) : null)),
    ),
    tankLitres,
    consumptionLitresPer100Km: 4 + random() * 4,
    startFuelLitres: tankLitres * (0.3 + random() * 0.7),
    minDestinationFuelLitres: random() < 0.5 ? tankLitres * random() * 0.5 : 0,
    strategy,
    requiredStationIds: random() < 0.5 ? [`s${Math.floor(random() * count)}`] : [],
    quality: 'routed',
  }
}

const stopsOf = (plan: RoutePlan): Stop[] =>
  plan.stops.map((s) => ({ id: s.stationId, litres: s.purchasedLitres }))

it('finds the best plan there is', () => {
  const random = randomFrom(12_345)
  const seen = { direct: 0, planned: 0, infeasible: 0 }
  for (let i = 0; i < CASES; i++) {
    const strategy = STRATEGIES[i % STRATEGIES.length]
    const input = randomTrip(random, strategy)
    const plan = planRoute(input)
    const best = cheapest(input)
    seen[plan.status]++
    expect(plan.status === 'infeasible', `case ${i}`).toBe(best == null)
    if (best == null) continue
    expect(cheapest(input, stopsOf(plan)), `case ${i}`).toBe(best)
  }
  // Each outcome is met often enough to mean something
  expect(Math.min(...Object.values(seen)), JSON.stringify(seen)).toBeGreaterThan(CASES / 20)
})

it('« Lowest price » never pays more than « Best trade-off » in as many stops', () => {
  const random = randomFrom(54_321)
  let differ = 0
  for (let i = 0; i < CASES; i++) {
    const trip = randomTrip(random, 'price')
    // Few litres to buy in a car's tank, at pumps a few cents apart
    const price: OptimizerInput = {
      ...trip,
      stations: trip.stations.map((s) => ({ ...s, priceMilli: 1_800 + (s.priceMilli % 40) })),
      tankLitres: 50,
      startFuelLitres: 12,
      minDestinationFuelLitres: 5,
      requiredStationIds: [],
    }
    const balanced: OptimizerInput = { ...price, strategy: 'balanced' }
    const [a, b] = [planRoute(price), planRoute(balanced)]
    if (a.status !== 'planned' || a.stops.length !== b.stops.length) continue
    // Priced the same way for both, the minutes left out
    const paid = (plan: RoutePlan) => cheapest(price, stopsOf(plan), 0)!
    expect(paid(a), `case ${i}`).toBeLessThanOrEqual(paid(b))
    if (paid(a) < paid(b)) differ++
  }
  expect(differ).toBeGreaterThan(10)
})
