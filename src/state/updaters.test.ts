import { distinctNames } from '../lib/stationNames'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  describeFavorites,
  withPricesRead,
  toggleBrandIn,
  setFavoriteIn,
  type FavoriteStation,
} from './store'

const station = (id: string): FavoriteStation => ({
  id,
  name: `Station ${id}`,
  init: id.slice(0, 2).toUpperCase(),
  lat: 43.6,
  lng: 1.44,
})

describe('setFavoriteIn', () => {
  const prev = [station('a'), station('b')]

  it('pins and unpins a station', () => {
    expect(setFavoriteIn(prev, station('c'), true).map((f) => f.id)).toEqual(['a', 'b', 'c'])
    expect(setFavoriteIn(prev, station('a'), false).map((f) => f.id)).toEqual(['b'])
    expect(prev.map((f) => f.id)).toEqual(['a', 'b'])
  })

  it('changes nothing when another tab has already done it', () => {
    expect(setFavoriteIn(prev, station('a'), true)).toBe(prev)
    expect(setFavoriteIn(prev, station('c'), false)).toBe(prev)
  })
})

describe('withPricesRead', () => {
  it('keeps the price of a star taken off, without what it had seen', () => {
    const entry = (id: string, value: number) => ({
      id,
      prices: { diesel: { value } },
      fetchedAt: 1,
      seen: { diesel: [{ milli: 1900, at: 0 }] },
    })
    const { seen: _, ...off } = entry('off', 1.8)
    const read = new Map([['on', entry('on', 1.7)]])
    expect(withPricesRead({ off: entry('off', 1.8), on: entry('on', 1.9) }, read)).toEqual({
      off,
      on: entry('on', 1.7),
    })
  })
})

describe('describeFavorites', () => {
  it('gives an address to the favorites that miss one, and touches no other', () => {
    const kept = { ...station('a'), address: '1 rue Haute' }
    const prev = [kept, station('b'), station('c')]
    const next = describeFavorites(prev, { a: { address: '2 rue Basse' }, b: { address: '3 rue Neuve' }, c: {} })
    expect(next.map((f) => f.address)).toEqual(['1 rue Haute', '3 rue Neuve', undefined])
    expect(next[0]).toBe(kept)
  })

  it('takes the name that was read, and its initials', () => {
    const prev = [station('pt-1'), station('pt-2')]
    const next = describeFavorites(prev, { 'pt-1': { name: 'Repsol · Grijó', init: 'RG' }, 'pt-2': { name: prev[1].name, init: 'ZZ' } })
    expect([next[0].name, next[0].init]).toEqual(['Repsol · Grijó', 'RG'])
    expect(next[1]).toBe(prev[1])
    expect(describeFavorites(next, { 'pt-1': { name: 'Repsol · Grijó', init: 'RG' } })).toBe(next)
  })

  const starred = (id: string, name: string, city: string, address: string) => ({ ...station(id), name, city, address })

  it('renames an older Spanish favorite, which is then told from a new one by its street', () => {
    const older = starred('es-1', 'Repsol · Coruña (A)', 'Coruña (A)', 'Poligono Pocomaco')
    const newer = starred('es-2', 'Repsol · A Coruña', 'A Coruña', 'Avenida de Finisterre')
    const next = describeFavorites([older, newer], { 'es-1': { name: 'Repsol · A Coruña', init: 'RA', city: 'A Coruña' } })
    expect([...distinctNames(next.map((f) => ({ ...f, city: f.city ?? '', address: f.address ?? '' }))).values()]).toEqual(['Repsol · Poligono Pocomaco', 'Repsol · Av. de Finisterre'])
  })

  it('takes the capitals of a French name, never one that lost its brand', () => {
    const older = starred('fr-1', 'TotalEnergies · Boulogne-Sur-Mer', 'Boulogne-Sur-Mer', '1 Boulevard Daunou')
    const city = 'Boulogne-sur-Mer'
    const named = (name: string) => describeFavorites([older], { 'fr-1': { name, init: 'TB', city } })[0]
    expect(named('TotalEnergies · Boulogne-sur-Mer')).toMatchObject({ name: 'TotalEnergies · Boulogne-sur-Mer', city })
    expect(named('Station · Boulogne-sur-Mer')).toBe(older)
  })

  it('gives a French favorite the brand it was saved without, and the new spelling of its brand', () => {
    const named = (saved: string, read: string) =>
      describeFavorites([starred('fr-1', saved, 'Metz', '1 rue Haute')], { 'fr-1': { name: read, init: 'XX', city: 'Metz' } })[0].name
    expect(named('Station · Metz', 'TotalEnergies · Metz')).toBe('TotalEnergies · Metz')
    expect(named('Station', 'Garage du Pont · Metz')).toBe('Garage du Pont · Metz')
    expect(named('AS24 · Metz', 'AS 24 · Metz')).toBe('AS 24 · Metz')
    expect(named('AS 24 · Metz', 'Station · Metz')).toBe('AS 24 · Metz')
    // Another brand, or two independents: the index may have the next pump
    expect(named('Avia · Metz', 'Esso · Metz')).toBe('Avia · Metz')
    expect(named('Garage du Pont · Metz', 'Garage Martin · Metz')).toBe('Garage du Pont · Metz')
    // « Station » begins the name of a brand too
    expect(named('Station U · Metz', 'Station · Metz')).toBe('Station U · Metz')
  })

  it('changes nothing when no address came', () => {
    const prev = [station('a')]
    expect(describeFavorites(prev, { a: {} })).toBe(prev)
    expect(describeFavorites(prev, {})).toBe(prev)
  })
})

describe('toggleBrandIn', () => {
  it('selects a brand that is not in the filter', () => {
    expect(toggleBrandIn(['TotalEnergies'], 'Leclerc')).toEqual(['TotalEnergies', 'Leclerc'])
  })

  it('deselects a brand already in the filter', () => {
    expect(toggleBrandIn(['TotalEnergies', 'Leclerc'], 'TotalEnergies')).toEqual(['Leclerc'])
  })

  it('leaves the previous selection untouched', () => {
    const prev = ['TotalEnergies']
    toggleBrandIn(prev, 'Leclerc')
    expect(prev).toEqual(['TotalEnergies'])
  })
})

// ── Purity ───────────────────────────────────────────────────────────────────
// These feed `useState` updaters, which React may invoke more than once
// for a single call — StrictMode does it deliberately, and the same guarantee
// is what lets React discard and replay a render. So they must return the same
// value every time and never write anything, persistence included.
describe('state updaters stay pure', () => {
  afterEach(() => {
    Reflect.deleteProperty(globalThis, 'localStorage')
  })

  it('write nothing to localStorage, however often they run', () => {
    const setItem = vi.fn()
    Object.defineProperty(globalThis, 'localStorage', {
      value: { getItem: vi.fn(() => null), setItem, removeItem: vi.fn() },
      configurable: true,
    })

    const run = () => [
      setFavoriteIn([station('a')], station('b'), true).map((f) => f.id),
      toggleBrandIn(['TotalEnergies'], 'Leclerc'),
    ]

    // A double invocation is indistinguishable from a single one
    expect(run()).toEqual(run())
    expect(setItem).not.toHaveBeenCalled()
  })
})
