import { describe, expect, it } from 'vitest'
import type { GeocodeResult } from '../data/types'
import type { SearchedPlace } from './persist'
import { MAX_SEARCH_HISTORY, enterChoice, pushSearchIn, searchRows, tripEndHistory } from './searchHistory'

const place = (label: string, kind: GeocodeResult['kind'] = 'locality'): GeocodeResult => ({
  label,
  sublabel: 'Haute-Garonne',
  point: { lat: 43.6, lng: 1.44 },
  kind,
})

const searched = (label: string, at: number): SearchedPlace => ({ ...place(label), at })

const labels = (rows: { place: GeocodeResult }[]) => rows.map((row) => row.place.label)

describe('tripEndHistory', () => {
  const at = (label: string, lat: number): SearchedPlace => ({ ...searched(label, 1), point: { lat, lng: 2.5 } })
  const history = [at('Rodez', 44.35), at('Rodez station', 44.3505), at('Albi', 43.93)]
  const rodez = { lat: 44.35, lng: 2.5 }
  const albi = { lat: 43.93, lng: 2.5 }
  const offered = (...args: [end: 'from' | 'to', ends: Parameters<typeof tripEndHistory>[2]]) =>
    tripEndHistory(history, ...args).map((p) => p.label)

  it('leaves out the place at the other end, within 100 m', () => {
    const ends = { fromIsCurrentPosition: false, fromPoint: rodez, toPoint: albi }
    expect(offered('to', ends)).toEqual(['Albi'])
    expect(offered('from', ends)).toEqual(['Rodez', 'Rodez station'])
  })

  it('keeps every place while the other end has no point, or is « My position »', () => {
    const all = history.map((p) => p.label)
    expect(offered('to', { fromIsCurrentPosition: false, fromPoint: null, toPoint: null })).toEqual(all)
    expect(offered('to', { fromIsCurrentPosition: true, fromPoint: rodez, toPoint: null })).toEqual(all)
  })
})

describe('pushSearchIn', () => {
  it('remembers a place at the top of the history', () => {
    expect(pushSearchIn([searched('Albi', 1)], place('Pau'), 2).map((p) => p.label)).toEqual([
      'Pau',
      'Albi',
    ])
  })

  it('stamps the entry with the time it was picked', () => {
    expect(pushSearchIn([], place('Pau'), 1234)[0].at).toBe(1234)
  })

  it('moves a place searched again back to the top instead of duplicating it', () => {
    const prev = [searched('Albi', 2), searched('Pau', 1)]
    expect(pushSearchIn(prev, place('Pau'), 3).map((p) => p.label)).toEqual(['Pau', 'Albi'])
  })

  it('treats accents and case as the same place', () => {
    const prev = [searched('Nîmes', 1)]
    expect(pushSearchIn(prev, place('NIMES'), 2).map((p) => p.label)).toEqual(['NIMES'])
  })

  it('drops the oldest entries past the cap', () => {
    const prev = Array.from({ length: MAX_SEARCH_HISTORY }, (_, i) => searched(`p${i}`, i))
    const next = pushSearchIn(prev, place('Pau'), 99)
    expect(next).toHaveLength(MAX_SEARCH_HISTORY)
    expect(next[next.length - 1].label).toBe(`p${MAX_SEARCH_HISTORY - 2}`)
  })

  it('keeps the places of the map through as many trips abroad, and offers the latest of both', () => {
    let history = [searched('Albi', 0)]
    for (let i = 1; i <= MAX_SEARCH_HISTORY + 1; i++)
      history = pushSearchIn(history, { ...place(`Abroad ${i}`), abroad: 'IT' }, i)
    expect(history.filter((p) => !p.abroad).map((p) => p.label)).toEqual(['Albi'])
    expect(history.filter((p) => p.abroad)).toHaveLength(MAX_SEARCH_HISTORY)

    const offered = labels(searchRows(history, [], ''))
    expect(offered).toHaveLength(MAX_SEARCH_HISTORY)
    expect(offered[0]).toBe(`Abroad ${MAX_SEARCH_HISTORY + 1}`)
    // Older than those, still found by its name
    expect(labels(searchRows(history, [], 'albi'))).toEqual(['Albi'])
  })

  it('leaves the previous history untouched', () => {
    const prev = [searched('Albi', 1)]
    pushSearchIn(prev, place('Pau'), 2)
    expect(prev.map((p) => p.label)).toEqual(['Albi'])
  })
})

describe('towns of one name', () => {
  const drome: GeocodeResult = {
    label: 'Valence',
    sublabel: '26, Drôme, Auvergne-Rhône-Alpes',
    point: { lat: 44.93, lng: 4.89 },
    kind: 'locality',
  }
  const tarn: GeocodeResult = {
    label: 'Valence',
    sublabel: '82, Tarn-et-Garonne, Occitanie',
    point: { lat: 44.11, lng: 0.89 },
    kind: 'locality',
  }

  it('offers the remembered one first, then the others', () => {
    const rows = searchRows([{ ...drome, at: 1 }], [drome, tarn], 'valence')
    expect(rows.map((row) => [row.place.sublabel, row.fromHistory])).toEqual([
      [drome.sublabel, true],
      [tarn.sublabel, false],
    ])
  })

  it('remembers both', () => {
    const next = pushSearchIn([{ ...drome, at: 1 }], tarn, 2)
    expect(next.map((p) => p.sublabel)).toEqual([tarn.sublabel, drome.sublabel])
  })
})

describe('a town typed by another of its names', () => {
  const at = (label: string, lat: number, lng: number, kind: GeocodeResult['kind'] = 'locality') => ({
    label,
    sublabel: '',
    point: { lat, lng },
    kind,
  })
  const oporto = at('Oporto', 41.1502, -8.6103)
  const village = at('Porto', 42.17, -6.89)
  const havre = at('Le Havre', 49.4938, 0.1077)
  const avenue = at('Avenue du Havre', 49.44, 1.08, 'street')
  const first = (history: SearchedPlace[], suggestions: GeocodeResult[], query: string) => {
    const rows = searchRows(history, suggestions, query)
    expect(enterChoice(history, suggestions, query, query, false)).toEqual({ kind: 'pick', place: rows[0].place })
    return rows.map((row) => row.place.label)
  }

  it('keeps the order of the geocoder', () => {
    expect(first([], [oporto, village], 'porto')).toEqual(['Oporto', 'Porto'])
  })

  it('passes a street of the history', () => {
    expect(first([{ ...avenue, at: 1 }], [havre], 'havre')).toEqual(['Le Havre', 'Avenue du Havre'])
    const estacion = { ...at('Estación de Porto', 41.14, -8.6, 'poi'), at: 1 }
    expect(first([estacion], [oporto, village], 'porto')[0]).toBe('Oporto')
  })

  it('stands for the town searched before', () => {
    const history = [{ ...avenue, at: 2 }, { ...havre, at: 1 }]
    expect(first(history, [havre], 'havre')).toEqual(['Le Havre', 'Avenue du Havre'])
  })
})

describe('searchRows', () => {
  it('offers the whole history, most recent first, on an empty query', () => {
    const history = [searched('Albi', 1), searched('Pau', 3), searched('Foix', 2)]
    const rows = searchRows(history, [], '')
    expect(labels(rows)).toEqual(['Pau', 'Foix', 'Albi'])
    expect(rows.every((row) => row.fromHistory)).toBe(true)
  })

  it('shows nothing when there is neither history nor an answer', () => {
    expect(searchRows([], [], '')).toEqual([])
  })

  it('ranks the matching history above the geocoder answers', () => {
    const history = [searched('Bordeaux centre', 1)]
    const rows = searchRows(history, [place('Bordères'), place('Bordeaux Lac')], 'bord')
    expect(labels(rows)).toEqual(['Bordeaux centre', 'Bordères', 'Bordeaux Lac'])
    expect(rows.map((row) => row.fromHistory)).toEqual([true, false, false])
  })

  it('keeps out the history entries the query does not match', () => {
    const history = [searched('Albi', 2), searched('Pau', 1)]
    expect(labels(searchRows(history, [], 'pa'))).toEqual(['Pau'])
  })

  it('matches a query typed without accents', () => {
    expect(labels(searchRows([searched('Nîmes', 1)], [], 'nimes'))).toEqual(['Nîmes'])
  })

  it('matches « st » with the « Saint » of a remembered place, and the reverse', () => {
    expect(labels(searchRows([searched('Saint-Malo', 1)], [], 'st malo'))).toEqual(['Saint-Malo'])
    expect(labels(searchRows([searched('Rue St Malo', 1)], [], 'saint-ma'))).toEqual(['Rue St Malo'])
    expect(labels(searchRows([searched('Strasbourg', 1)], [], 'st'))).toEqual(['Strasbourg'])
  })

  it('shows a place the geocoder repeats only once, as a remembered one', () => {
    const rows = searchRows([searched('Pau', 1)], [place('Pau'), place('Pauillac')], 'pau')
    expect(labels(rows)).toEqual(['Pau', 'Pauillac'])
    expect(rows[0].fromHistory).toBe(true)
  })

  it('leaves the geocoder answers alone when nothing is remembered', () => {
    const rows = searchRows([], [place('Bayonne'), place('Rue de Bayonne', 'street')], 'bayonne')
    expect(labels(rows)).toEqual(['Bayonne', 'Rue de Bayonne'])
    expect(rows.some((row) => row.fromHistory)).toBe(false)
  })

  it.each([
    ['Lyon', 'Gare de Lyon'],
    ['Paris', '12 Rue de Paris 31000 Toulouse'],
    ['Nice', 'Venice Beach'],
  ])('puts the town of « %s » before « %s », looked up before', (town, before) => {
    const history = [searched(before, 1)]
    expect(labels(searchRows(history, [place(town)], town.toLowerCase()))).toEqual([town, before])
    expect(enterChoice(history, [place(town)], town, town, false)).toEqual({ kind: 'pick', place: place(town) })
  })

  it('keeps the history first while the name is not whole', () => {
    expect(labels(searchRows([searched('Gare de Lyon', 1)], [place('Lyon')], 'Lyo'))).toEqual(['Gare de Lyon', 'Lyon'])
  })

  it('keeps it first against a street or a shop of that name', () => {
    expect(labels(searchRows([searched('Gare de Lyon', 1)], [place('Lyon', 'poi')], 'Lyon'))).toEqual(['Gare de Lyon', 'Lyon'])
  })

  it('leaves the stored history untouched while ordering it', () => {
    const history = [searched('Albi', 1), searched('Pau', 3)]
    searchRows(history, [], '')
    expect(history.map((p) => p.label)).toEqual(['Albi', 'Pau'])
  })
})

describe('a pasted position', () => {
  const paste = (text: string) => searchRows([], [], text)[0].place

  it('is the only row, over the history and the answers of an older text', () => {
    const history = [{ ...paste('43.6045, 1.4440'), at: 2 }, searched('Toulouse', 1)]
    const rows = searchRows(history, [place('Toulon')], '43.60450, 1.44400')
    expect(rows).toEqual([{ place: paste('43.6045, 1.4440'), fromHistory: false }])
  })

  it('is what Enter takes, before any answer', () => {
    expect(enterChoice([], [place('Toulon')], 'toulon', '43.6045, 1.4440', true)).toEqual({
      kind: 'pick',
      place: paste('43.6045, 1.4440'),
    })
  })

  it('is remembered once, apart from the same figures on the other side of Greenwich', () => {
    const east = pushSearchIn([], paste('43.6045, 1.4440'), 1)
    expect(pushSearchIn(east, paste('43,6045; 1,4440'), 2)).toHaveLength(1)
    expect(labels(pushSearchIn(east, paste('43.6045, -1.4440'), 2).map((p) => ({ place: p })))).toEqual([
      '43.60450, -1.44400',
      '43.60450, 1.44400',
    ])
  })
})

describe('enterChoice', () => {
  it('takes the top row when the suggestions answer the text on screen', () => {
    const choice = enterChoice([], [place('Toulon'), place('Toulonjac')], 'Toulon', 'Toulon', false)
    expect(choice).toEqual({ kind: 'pick', place: place('Toulon') })
  })

  it('waits instead of taking a row left over from an older query', () => {
    expect(enterChoice([], [place('Toul')], 'Tou', 'Toulon', true)).toEqual({ kind: 'wait' })
  })

  it('does nothing on leftover rows once no search is under way', () => {
    expect(enterChoice([], [place('Toul')], 'Tou', 'Toulon', false)).toEqual({ kind: 'none' })
  })

  it('takes a partial answer to the current text while other sources still search', () => {
    const choice = enterChoice([], [place('Toulon')], 'Toulon', 'Toulon', true)
    expect(choice).toEqual({ kind: 'pick', place: place('Toulon') })
  })

  it('waits when the current text has no row yet and the search still runs', () => {
    expect(enterChoice([], [], 'Toulon', 'Toulon', true)).toEqual({ kind: 'wait' })
    expect(enterChoice([], [], null, 'Toulon', true)).toEqual({ kind: 'wait' })
  })

  it('does nothing when the search concluded without a row', () => {
    expect(enterChoice([], [], 'Zzzzzz', 'Zzzzzz', false)).toEqual({ kind: 'none' })
  })

  it('takes a remembered place matching the text without waiting for the geocoder', () => {
    const choice = enterChoice([searched('Toulon', 1)], [place('Toul')], 'Tou', 'Toulon', true)
    expect(choice).toEqual({ kind: 'pick', place: searched('Toulon', 1) })
  })

  it('waits for the town when a remembered place only contains the text', () => {
    const history = [searched('Gare de Lyon', 1)]
    expect(enterChoice(history, [], null, 'Lyon', true)).toEqual({ kind: 'wait' })
    expect(enterChoice(history, [place('Lyonnaise', 'street')], 'Lyon', 'Lyon', true)).toEqual({ kind: 'wait' })
    expect(enterChoice(history, [place('Lyon')], 'Lyon', 'Lyon', true)).toEqual({ kind: 'pick', place: place('Lyon') })
  })

  it('takes that place once the search has ended without the town', () => {
    const history = [searched('Gare de Lyon', 1)]
    expect(enterChoice(history, [], null, 'Lyon', false)).toEqual({ kind: 'pick', place: history[0] })
  })

  it('takes the most recent remembered place on an empty query', () => {
    const choice = enterChoice([searched('Albi', 1), searched('Pau', 2)], [], null, '', false)
    expect(choice).toEqual({ kind: 'pick', place: searched('Pau', 2) })
  })

  it('ignores whitespace around the text when matching it to its answer', () => {
    expect(enterChoice([], [place('Toulon')], 'Toulon', 'Toulon ', false).kind).toBe('pick')
  })
})
