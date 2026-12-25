import { describe, expect, it } from 'vitest'
import {
  atSea,
  crossingsOf,
  drivenKm,
  drivingSpeedKmh,
  minutesBetween,
  placeAtDrivenKm,
  planPositionKm,
} from './crossings'
import type { Route } from '../data/types'

/** Marseille to Ajaccio, as OSRM gives it: Nice to Bastia by sea */
const AJACCIO: Route = {
  distanceKm: 589,
  durationMin: 744,
  polyline: [],
  crossings: [{ fromKm: 202, toKm: 441, durationMin: 450 }],
}
const ROAD: Route = { distanceKm: 300, durationMin: 180, polyline: [] }

describe('a trip with a ferry', () => {
  it('counts the kilometres and the minutes at sea, part of a crossing included', () => {
    expect(atSea(AJACCIO, 0, 589)).toEqual({ km: 239, min: 450 })
    expect(atSea(AJACCIO, 0, 202)).toEqual({ km: 0, min: 0 })
    expect(atSea(AJACCIO, 0, 202 + 239 / 2)).toEqual({ km: 119.5, min: 225 })
    expect(drivenKm(AJACCIO, 0, 589)).toBe(350)
    expect(drivenKm(AJACCIO, 441, 589)).toBe(148)
  })

  it('never places a driven kilometre at sea', () => {
    expect(placeAtDrivenKm(AJACCIO, 150)).toBe(150)
    expect(placeAtDrivenKm(AJACCIO, 202)).toBe(202)
    expect(placeAtDrivenKm(AJACCIO, 203)).toBe(442)
    expect(placeAtDrivenKm(AJACCIO, 310)).toBe(549)
  })

  it('keeps the two ports in the order of the trip', () => {
    const [left, reached] = [202, 441].map((km) => planPositionKm(AJACCIO, km))
    expect(reached).toBeGreaterThan(left)
    expect(reached).toBeCloseTo(left, 2)
    expect(placeAtDrivenKm(AJACCIO, reached)).toBeCloseTo(441, 2)
  })

  it('drives at the speed of the road, and waits at sea', () => {
    expect(drivingSpeedKmh(AJACCIO)).toBeCloseTo((350 / 294) * 60)
    expect(minutesBetween(AJACCIO, 0, 101)).toBeCloseTo((101 / 350) * 294)
    expect(minutesBetween(AJACCIO, 0, 589)).toBeCloseTo(744)
  })

  it('changes nothing on a road', () => {
    expect(atSea(ROAD, 0, 300)).toEqual({ km: 0, min: 0 })
    expect(placeAtDrivenKm(ROAD, 250)).toBe(250)
    expect(planPositionKm(ROAD, 250)).toBe(250)
    expect(drivingSpeedKmh(ROAD)).toBe(100)
    expect(minutesBetween(ROAD, 100, 200)).toBeCloseTo(60)
  })
})

describe('crossingsOf', () => {
  const road = (km: number) => ({ ferry: false, km, min: km })
  const ferry = (km: number, min: number) => ({ ferry: true, km, min })

  it('places each ferry on the route, one in two steps as one', () => {
    expect(crossingsOf([road(202), ferry(200, 400), ferry(39, 50), road(100), ferry(10, 30), road(38)])).toEqual([
      { fromKm: 202, toKm: 441, durationMin: 450 },
      { fromKm: 541, toKm: 551, durationMin: 30 },
    ])
  })

  it('has none on a road', () => expect(crossingsOf([road(10), road(20)])).toEqual([]))
})
