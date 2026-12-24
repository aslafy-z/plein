import { describe, expect, it } from 'vitest'
import { placeLabels, type PinSpot } from './pinLabels'

const spot = (id: string, x: number, y: number, over: Partial<PinSpot> = {}): PinSpot => ({
  id,
  x,
  y,
  width: 50,
  height: 35,
  ...over,
})
const ids = (spots: PinSpot[], max = 15) => [...placeLabels(spots, max)]

describe('placeLabels', () => {
  it('labels the best of two that would overlap', () => {
    expect(ids([spot('best', 100, 100), spot('next', 130, 110), spot('apart', 200, 100)])).toEqual([
      'best',
      'apart',
    ])
  })

  it('never covers the dot of a better station', () => {
    // `b` lost its label to `a`; the label of `c` would stand right on its dot
    const spots = [spot('a', 100, 100), spot('b', 140, 100), spot('c', 156, 118)]
    expect(ids(spots)).toEqual(['a'])
    // Without `b`, `c` is free
    expect(ids([spots[0], spots[2]])).toEqual(['a', 'c'])
  })

  it('may cover a worse one', () => {
    expect(ids([spot('a', 100, 100), spot('worse', 100, 85)])).toEqual(['a'])
  })

  it('always labels the selected and the recommended stations, and stops at the cap', () => {
    const spots = [
      spot('selected', 100, 100, { always: true }),
      spot('recommended', 105, 100, { always: true }),
      spot('third', 300, 100),
      spot('fourth', 500, 100),
    ]
    expect(ids(spots, 3)).toEqual(['selected', 'recommended', 'third'])
  })

  it('labels a favorite past the cap and over a dot, unless a better label hides it', () => {
    const best = spot('best', 100, 100, { always: true })
    const dot = spot('dot', 130, 100)
    expect(ids([best, dot, spot('fav', 160, 110, { favorite: true })], 1)).toEqual(['best', 'fav'])
    // Edges touching
    expect(ids([best, spot('fav', 148, 100, { favorite: true })])).toEqual(['best', 'fav'])
    // Half under the best one
    expect(ids([best, spot('fav', 125, 100, { favorite: true })])).toEqual(['best'])
  })
})
