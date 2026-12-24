import { describe, expect, it } from 'vitest'
import type { Station } from '../data/types'
import { namedAsFavorite } from './favoriteName'

const station: Station = {
  id: 'fr-1',
  name: 'Station · Lyon',
  init: 'LY',
  lat: 45.76,
  lng: 4.83,
  address: '',
  city: 'Lyon',
  prices: {},
  tags: [],
  services: [],
  highway: false,
}

describe('namedAsFavorite', () => {
  it('gives the name and the brand the favorite was saved with', () => {
    expect(namedAsFavorite(station, { name: 'TotalEnergies · Lyon', init: 'TO' })).toMatchObject({
      name: 'TotalEnergies · Lyon',
      init: 'TO',
      brand: 'TotalEnergies',
    })
  })

  it('makes no brand of a name that holds none', () => {
    const named = namedAsFavorite(station, { name: 'Station · Lyon', init: 'LY' })
    expect(named.brand).toBeUndefined()
  })

  it('leaves a station the source names, and one that is no favorite', () => {
    const branded = { ...station, name: 'Avia · Lyon', brand: 'Avia' }
    expect(namedAsFavorite(branded, { name: 'TotalEnergies · Lyon', init: 'TO' })).toBe(branded)
    expect(namedAsFavorite(station, undefined)).toBe(station)
  })
})
