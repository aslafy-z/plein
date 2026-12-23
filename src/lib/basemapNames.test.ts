import { describe, expect, it } from 'vitest'
import { nameIn } from './basemapNames'

// As OpenFreeMap's `positron` and `dark` write it
const FIELD = [
  'case',
  ['has', 'name:nonlatin'],
  ['concat', ['get', 'name:latin'], '\n', ['get', 'name:nonlatin']],
  ['coalesce', ['get', 'name_en'], ['get', 'name']],
]
const style = {
  layers: [
    { id: 'place_city', 'source-layer': 'place', layout: { 'text-field': FIELD, 'text-size': 12 } },
    { id: 'highway_name_other', 'source-layer': 'transportation_name', layout: { 'text-field': FIELD } },
    { id: 'highway_name_motorway', 'source-layer': 'transportation_name', layout: { 'text-field': ['to-string', ['get', 'ref']] } },
    { id: 'water', paint: {} },
  ],
}

/** The few MapLibre operators the labels use */
function evaluate(e: unknown, p: Record<string, string>): unknown {
  if (!Array.isArray(e)) return e
  const [op, ...args] = e
  const value = (i: number) => evaluate(args[i], p)
  if (op === 'has') return args[0] in p
  if (op === 'get') return p[args[0]] ?? null
  if (op === 'concat') return args.map((_, i) => value(i)).join('')
  if (op === 'coalesce') return args.map((_, i) => value(i)).find((v) => v != null)
  if (op === 'case') {
    for (let i = 0; i + 1 < args.length; i += 2) if (value(i)) return value(i + 1)
    return value(args.length - 1)
  }
  throw new Error(`operator ${op}`)
}

/** What the map writes for a feature of the tiles */
const drawn = (layer: number, language: string, properties: Record<string, string>) =>
  evaluate((nameIn(style, language).layers[layer].layout as Record<string, unknown>)['text-field'], properties)

describe('nameIn', () => {
  const london = { name: 'London', name_en: 'London', 'name:fr': 'Londres', 'name:pt': 'Londres' }
  const algiers = { name: 'Alger الجزائر', name_en: 'Algiers', 'name:fr': 'Alger', 'name:latin': 'Alger', 'name:nonlatin': 'الجزائر' }

  it('names a place in the language of the app', () => {
    expect(drawn(0, 'fr', london)).toBe('Londres')
    expect(drawn(0, 'fr', algiers)).toBe('Alger')
  })

  it('falls back on the local name, never on English', () => {
    expect(drawn(0, 'ca', { name: 'Wien', name_en: 'Vienna' })).toBe('Wien')
    expect(drawn(0, 'ca', algiers)).toBe('Alger\nالجزائر')
  })

  it('keeps the name of a road as the signs write it', () => {
    expect(drawn(1, 'es', { name: 'Avinguda Diagonal', name_en: 'Diagonal Avenue', 'name:es': 'Avenida Diagonal' })).toBe('Avinguda Diagonal')
  })

  it('leaves road numbers, and layers without a label, alone', () => {
    const out = nameIn(style, 'fr')
    expect(out.layers[2]).toBe(style.layers[2])
    expect(out.layers[3]).toBe(style.layers[3])
    expect((out.layers[0].layout as Record<string, unknown>)['text-size']).toBe(12)
  })
})
