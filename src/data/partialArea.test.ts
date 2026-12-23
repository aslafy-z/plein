import { describe, expect, it } from 'vitest'
import { carryMissing, fillMissing, missingRetryMs } from './partialArea'
import type { Station } from './types'

const CENTER = { lat: 42.69, lng: 2.89 }

const station = (id: string, dLat = 0): Station => ({
  id,
  name: id,
  init: 'ST',
  lat: CENTER.lat + dLat,
  lng: CENTER.lng,
  address: '',
  city: '',
  prices: {},
  tags: [],
  services: [],
  highway: false,
})

const ids = (r: { stations: Station[] }) => r.stations.map((s) => s.id)

describe('carryMissing', () => {
  const fetched = { stations: [station('fr-1')], fetchedAt: 9_000 }

  it('completes the answer with the last known stations of the missing country', () => {
    const earlier = { stations: [station('fr-1'), station('fr-gone'), station('es-1')], fetchedAt: 1_000 }
    const res = carryMissing(fetched, earlier, ['es'], CENTER, 30)
    // A French station the fresh answer no longer lists has closed
    expect(ids(res)).toEqual(['fr-1', 'es-1'])
    expect(res.fetchedAt).toBe(1_000)
  })

  it('leaves out what lies beyond the disc', () => {
    const earlier = { stations: [station('es-far', 1)], fetchedAt: 1_000 }
    expect(carryMissing(fetched, earlier, ['es'], CENTER, 30)).toEqual(fetched)
  })

  it('keeps the fresh time when nothing is carried over', () => {
    expect(carryMissing(fetched, null, ['es'], CENTER, 30)).toEqual(fetched)
    const earlier = { stations: [station('es-1')], fetchedAt: 1_000 }
    expect(carryMissing(fetched, earlier, [], CENTER, 30)).toEqual(fetched)
  })
})

describe('fillMissing', () => {
  const area = { center: CENTER, radiusKm: 30, fetchedAt: 9_000 }
  const standing = { stations: [station('fr-1'), station('es-old'), station('ad-old')], fetchedAt: 1_000 }

  it('replaces what was carried over for the country that answers', () => {
    const res = fillMissing(standing, area, ['es'], [
      { country: 'es', stations: [station('es-new')], fetchedAt: 9_500, coveredKm: 30 },
    ])
    expect(ids(res)).toEqual(['fr-1', 'ad-old', 'es-new'])
    expect(res.missing).toBeUndefined()
    // Nothing carried is left: as old as the answer it completes
    expect(res.fetchedAt).toBe(9_000)
    expect(res.radiusKm).toBe(30)
  })

  it('still names the others, and keeps the age of their old prices', () => {
    const res = fillMissing(standing, area, ['es', 'ad'], [
      { country: 'es', stations: [], fetchedAt: 9_500, coveredKm: 12 },
    ])
    expect(res.missing).toEqual(['ad'])
    expect(res.fetchedAt).toBe(1_000)
    expect(res.radiusKm).toBe(12)
  })
})

describe('missingRetryMs', () => {
  it('doubles from one minute', () => {
    expect([0, 1, 2, 3].map(missingRetryMs)).toEqual([60_000, 120_000, 240_000, 480_000])
  })
})
