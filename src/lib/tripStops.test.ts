import { describe, expect, it } from 'vitest'
import { parseRouteUrl, routeUrlQuery, tripEnds, type RouteUrlView } from './routeUrl'
import { tripEndsKey } from './tripStops'

const TOULOUSE = { lat: 43.604652, lng: 1.444209 }
const BORDEAUX = { lat: 44.837789, lng: -0.57918 }
const end = (text: string, point: typeof TOULOUSE | null = null, isCurrentPosition = false) => ({
  text, point, isCurrentPosition,
})
const key = tripEndsKey({ from: end('Toulouse', TOULOUSE), to: end('Bordeaux', BORDEAUX) })

describe('tripEndsKey', () => {
  it('tells another end, either side, and the way back', () => {
    expect(tripEndsKey({ from: end('Albi'), to: end('Bordeaux', BORDEAUX) })).not.toBe(key)
    expect(tripEndsKey({ from: end('Toulouse', TOULOUSE), to: end('Pau') })).not.toBe(key)
    expect(tripEndsKey({ from: end('Bordeaux', BORDEAUX), to: end('Toulouse', TOULOUSE) })).not.toBe(key)
  })

  it('follows the place, not its name, and « My position » wherever it is', () => {
    expect(tripEndsKey({ from: end('Home', TOULOUSE), to: end('Bordeaux', BORDEAUX) })).toBe(key)
    const from = (point: typeof TOULOUSE | null) =>
      tripEndsKey({ from: end('', point, true), to: end('Bordeaux', BORDEAUX) })
    expect(from(null)).toBe(from(TOULOUSE))
    expect(from(TOULOUSE)).not.toBe(key)
  })

  it('is the same once the page is loaded again from its address', () => {
    for (const fromIsCurrentPosition of [false, true]) {
      const view: RouteUrlView = {
        fromPoint: TOULOUSE, fromLabel: fromIsCurrentPosition ? '' : 'Toulouse', fromIsCurrentPosition,
        toPoint: BORDEAUX, toLabel: 'Bordeaux', fuel: 'diesel', mode: 'balanced', vehicle: 'car', tank: 50,
        consumption: 6.5, startTankPct: 50, arrivalTankPct: 10, avoidMotorway: false, avoidToll: false,
        departAt: null, stops: [],
      }
      const read = tripEnds(parseRouteUrl(routeUrlQuery(view)))
      expect(
        tripEndsKey({
          from: end(read.fromText, read.fromPoint, read.fromIsCurrentPosition),
          to: end(read.toText, read.toPoint),
        }),
      ).toBe(
        tripEndsKey({ from: end('Toulouse', TOULOUSE, fromIsCurrentPosition), to: end('Bordeaux', BORDEAUX) }),
      )
    }
  })
})
