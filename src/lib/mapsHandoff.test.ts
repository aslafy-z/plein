import { describe, expect, it } from 'vitest'
import type { Station } from '../data/types'
import { mapsHandoffUrl, mapsSiteInUse, mapsSites, tripHandoffUrl } from './mapsHandoff'

// 65 ROUTE D AGDE: the gouv flux puts it at 43.628, 1.48, some 370 m off
// the TotalEnergies pumps OSM has at 43.62633, 1.47603
const feed: Station = {
  id: 'fr-31000004',
  name: 'TotalEnergies · Balma',
  init: 'TO',
  brand: 'TotalEnergies',
  lat: 43.628,
  lng: 1.48,
  address: '65 ROUTE D AGDE',
  city: 'Balma',
  postalCode: '31000',
  prices: {},
  tags: [],
  services: [],
  highway: false,
}
const forecourt: Station = { ...feed, lat: 43.62633, lng: 1.47603, positionFromPoi: true }
const query = encodeURIComponent('TotalEnergies 65 ROUTE D AGDE 31000 Balma')

describe('mapsSiteInUse', () => {
  it('opens Google Maps in a window and Apple Maps on an iPhone by default', () => {
    expect(mapsSiteInUse(false)).toBe('google')
    expect(mapsSiteInUse(true)).toBe('apple')
  })

  it('takes every choice the platform offers', () => {
    for (const ios of [false, true]) {
      for (const site of mapsSites(ios)) expect(mapsSiteInUse(ios, site)).toBe(site)
    }
  })

  it('falls back on an iPhone from OpenStreetMap, which has no app there', () => {
    expect(mapsSites(true)).not.toContain('osm')
    expect(mapsSiteInUse(true, 'osm')).toBe('apple')
  })
})

describe('mapsHandoffUrl', () => {
  it('hands every app the point of a station sitting on its OSM forecourt', () => {
    expect(mapsHandoffUrl('google', forecourt)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=43.62633,1.47603&travelmode=driving',
    )
    expect(mapsHandoffUrl('waze', forecourt)).toBe(
      'https://www.waze.com/ul?ll=43.62633%2C1.47603&navigate=yes',
    )
    expect(mapsHandoffUrl('apple', forecourt)).toBe(
      'https://maps.apple.com/?daddr=43.62633,1.47603&dirflg=d',
    )
    expect(mapsHandoffUrl('osm', forecourt)).toBe(
      'https://www.openstreetmap.org/directions?to=43.62633%2C1.47603',
    )
    expect(mapsHandoffUrl('android', forecourt)).toBe(
      `geo:43.62633,1.47603?q=43.62633,1.47603(${encodeURIComponent('TotalEnergies · Balma')})`,
    )
  })

  it.each([
    ['pt-65123', 'Galp', 'Lisboa', '1000-001'],
    ['es-5122', 'Repsol', 'Burgos', '09007'],
    ['lu-node-1', 'Aral', 'Luxembourg', '1470'],
  ])('hands every app the point of %s, whose source has it right', (id, brand, city, postalCode) => {
    const name = `${brand} · ${city}`
    const abroad: Station = { ...feed, id, brand, city, postalCode, name, lat: 40.5, lng: -3.5 }
    expect(mapsHandoffUrl('google', abroad)).toBe(
      'https://www.google.com/maps/dir/?api=1&destination=40.5,-3.5&travelmode=driving',
    )
    expect(mapsHandoffUrl('waze', abroad)).toBe('https://www.waze.com/ul?ll=40.5%2C-3.5&navigate=yes')
    expect(mapsHandoffUrl('apple', abroad)).toBe('https://maps.apple.com/?daddr=40.5,-3.5&dirflg=d')
    expect(mapsHandoffUrl('osm', abroad)).toBe('https://www.openstreetmap.org/directions?to=40.5%2C-3.5')
    expect(mapsHandoffUrl('android', abroad)).toBe(
      `geo:40.5,-3.5?q=40.5,-3.5(${encodeURIComponent(name)})`,
    )
  })

  it("searches by name when the point is only the source's geocode", () => {
    expect(mapsHandoffUrl('google', feed)).toBe(
      `https://www.google.com/maps/dir/?api=1&destination=${query}&travelmode=driving`,
    )
    expect(mapsHandoffUrl('waze', feed)).toBe(`https://www.waze.com/ul?q=${query}&navigate=yes`)
  })

  it('anchors the name search on the point where the app can', () => {
    expect(mapsHandoffUrl('apple', feed)).toBe(
      `https://maps.apple.com/?daddr=${query}&sll=43.628,1.48&dirflg=d`,
    )
    expect(mapsHandoffUrl('android', feed)).toBe(`geo:43.628,1.48?q=${query}`)
  })

  it('always gives OpenStreetMap the point: its geocoder finds no brand', () => {
    expect(mapsHandoffUrl('osm', feed)).toBe(
      'https://www.openstreetmap.org/directions?to=43.628%2C1.48',
    )
  })

  it('starts OpenStreetMap from a fresh fix, the one site that cannot locate the user', () => {
    const here = { lat: 43.6047, lng: 1.4442 }
    expect(mapsHandoffUrl('osm', forecourt, here)).toBe(
      'https://www.openstreetmap.org/directions?from=43.6047%2C1.4442&to=43.62633%2C1.47603',
    )
    expect(mapsHandoffUrl('osm', forecourt, null)).toBe(
      'https://www.openstreetmap.org/directions?to=43.62633%2C1.47603',
    )
    // Every other app finds the user itself: a fixed start would only go stale
    for (const to of ['google', 'waze', 'apple', 'android'] as const) {
      expect(mapsHandoffUrl(to, forecourt, here)).toBe(mapsHandoffUrl(to, forecourt))
    }
  })

  it('keeps the point when there is nothing to search for', () => {
    const coords = 'https://www.google.com/maps/dir/?api=1&destination=43.628,1.48&travelmode=driving'
    expect(mapsHandoffUrl('google', { ...feed, brand: undefined })).toBe(coords)
    expect(mapsHandoffUrl('google', { ...feed, address: '' })).toBe(coords)
    expect(mapsHandoffUrl('android', { ...feed, brand: undefined, name: 'Station · Balma' })).toBe(
      `geo:43.628,1.48?q=43.628,1.48(${encodeURIComponent('Station · Balma')})`,
    )
  })
})

describe('tripHandoffUrl', () => {
  const from = { lat: 43.6, lng: 1.44 }
  const to = { lat: 44.84, lng: -0.58 }
  const base = 'https://www.google.com/maps/dir/?api=1'

  it('starts from the fix of the maps app when the trip names no departure', () => {
    expect(tripHandoffUrl({ to, stops: [] })).toBe(
      `${base}&destination=44.84,-0.58&travelmode=driving`,
    )
  })

  it('carries the stops in driving order', () => {
    const stops = [{ lat: 44, lng: 1 }, { lat: 44.5, lng: 0 }]
    expect(tripHandoffUrl({ from, to, stops })).toBe(
      `${base}&origin=43.6,1.44&destination=44.84,-0.58&waypoints=44%2C1%7C44.5%2C0&travelmode=driving`,
    )
  })

  it('carries what the trip avoids', () => {
    const avoid = (over: object) =>
      new URL(tripHandoffUrl({ to, stops: [], ...over })).searchParams.get('avoid')
    expect(avoid({})).toBeNull()
    expect(avoid({ avoidToll: true })).toBe('tolls')
    expect(avoid({ avoidMotorway: true })).toBe('highways')
    expect(avoid({ avoidToll: true, avoidMotorway: true })).toBe('tolls,highways')
  })
})
