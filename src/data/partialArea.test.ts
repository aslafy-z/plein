import { describe, expect, it } from 'vitest'
import { carryMissing } from './partialArea'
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
