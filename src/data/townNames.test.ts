import { afterEach, describe, expect, it, vi } from 'vitest'
import { getLocale, overwriteGetLocale } from '../paraglide/runtime.js'
import { BAN_ANSWERS } from './fr/banAnswers.testdata'
import { getProviders } from './providers'
import { findTown } from './townNames'
import type { GeocodeResult } from './types'

const TOULOUSE = { lat: 43.6047, lng: 1.4442 }
const HENDAYE = { lat: 43.3608, lng: -1.7596 }
const MADRID = { lat: 40.4168, lng: -3.7038 }

describe('findTown', () => {
  const named = (query: string, locale: Parameters<typeof findTown>[1] = 'fr') => {
    const town = findTown(query, locale)
    return town && [town.row.label, town.country]
  }

  it.each([
    ['Saragosse', 'Saragosse', 'es'],
    ['zaragoza', 'Saragosse', 'es'],
    ['Perpinyà', 'Perpignan', 'fr'],
    ['la junquera', 'La Jonquera', 'es'],
    ['jonquera', 'La Jonquera', 'es'],
    ['Lisbon', 'Lisbonne', 'pt'],
    ['Pas de la Case', 'Le Pas de la Case', 'ad'],
    ['Luxemburgo', 'Luxembourg', 'lu'],
    ['st sébastien', 'Saint-Sébastien', 'es'],
    ['irun', 'Irun', 'es'],
    ['iruña', 'Pampelune', 'es'],
    ['iruñ', 'Pampelune', 'es'],
    ['hospitalet', 'L\'Hospitalet de Llobregat', 'es'],
  ])('finds « %s »', (query, label, country) => {
    expect(named(query)).toEqual([label, country])
  })

  it('names the town in the language of the app', () => {
    expect(named('saragosse', 'es')).toEqual(['Zaragoza', 'es'])
    expect(named('perpignan', 'ca')).toEqual(['Perpinyà', 'fr'])
    expect(named('perpignan', 'en')).toEqual(['Perpignan', 'fr'])
  })

  it('takes the start of a name from four letters, when it begins one town only', () => {
    expect(named('sar')).toBeNull()
    expect(named('sara')).toEqual(['Saragosse', 'es'])
    // San Sebastián, Santiago, Sant Julià, Saint-Jean-de-Luz in Catalan
    expect(named('sant')).toBeNull()
    expect(named('saint')).toBeNull()
  })

  it('does not take a text that goes on past the name', () => {
    expect(named('rue de barcelone')).toBeNull()
    expect(named('barcelone du gers')).toBeNull()
  })

  it('is certain of a whole name no other town bears', () => {
    expect(findTown('saragosse', 'fr')?.certain).toBe(true)
    expect(findTown('sarago', 'fr')?.certain).toBe(false)
    expect(findTown('grenade', 'fr')?.certain).toBe(false)
    expect(findTown('granada', 'fr')?.certain).toBe(true)
  })

  it('knows the town in the answer of a source, and leaves its namesakes', () => {
    const town = findTown('grenade', 'fr')!
    const at = (label: string, lat: number, lng: number): GeocodeResult => ({
      label, sublabel: '', point: { lat, lng }, kind: 'locality',
    })
    expect(town.covers(at('Granada', 37.18, -3.6))).toBe(true)
    expect(town.covers(at('Grenade', 43.77, 1.29))).toBe(false)
    expect(town.covers({ ...at('Granada', 37.18, -3.6), kind: 'street' })).toBe(false)
  })
})

describe('the search of « Automatic » and the towns under another name', () => {
  const locale = getLocale()
  afterEach(() => {
    vi.unstubAllGlobals()
    overwriteGetLocale(() => locale)
  })

  /** The BAN answers what it answered when recorded, every other source nothing */
  const stubFetch = (query: string, ban: unknown = BAN_ANSWERS[query]) =>
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const features = String(input).includes('index=address') ? ban : []
      const body = String(input).includes('cartociudad') ? [] : { features, suggestions: [] }
      return { ok: true, status: 200, json: async () => body } as Response
    }))

  const { geocode } = getProviders('auto')
  const search = async (query: string, near = TOULOUSE, ban?: unknown[]) => {
    stubFetch(query, ban)
    const partials: GeocodeResult[][] = []
    const rows = await geocode.search(query, { near, onPartial: (r) => partials.push(r) })
    return { rows, partials }
  }

  it.each([
    ['saragosse', 'Saragosse', 'es'],
    ['perpinya', 'Perpignan', 'fr'],
  ])('puts the town first for « %s », before any source has answered', async (query, label, country) => {
    const { rows, partials } = await search(query)
    expect([rows[0].label, rows[0].country]).toEqual([label, country])
    expect(partials[0].map((r) => r.label)).toEqual([label])
  })

  it('leaves the lead to a town of the home country that bears the name', async () => {
    const near = await search('grenade')
    expect(near.rows[0]).toMatchObject({ label: 'Grenade', sublabel: '31, Haute-Garonne, Occitanie' })
    expect(near.rows.find((r) => r.country === 'es')?.label).toBe('Grenade')
    // Never on top while the home country has not answered: Enter would take it
    expect(near.partials.filter(([first]) => first?.country === 'es')).toEqual([])

    const abroad = await search('grenade', MADRID)
    expect(abroad.rows[0]).toMatchObject({ label: 'Grenade', country: 'es' })
  })

  it('leaves a town begun by its own name to the source of its country', async () => {
    // Toul is a town too: Enter must not go to Toulouse
    const toul = await search('toul')
    expect(toul.rows.slice(0, 2).map((r) => r.label)).toEqual(['Toul', 'Toulouse'])
    expect(toul.partials.filter(([first]) => first?.label === 'Toulouse')).toEqual([])
    // No town there says « La Roche », only streets
    expect((await search('la roche')).rows[0].label).toBe('La Rochelle')
  })

  it('leaves the lead to a town the text names whole, over a name only begun', async () => {
    const town = {
      properties: { label: 'Sarago', context: '64, Pyrénées-Atlantiques', type: 'municipality' },
      geometry: { coordinates: [-1.5, 43.3] },
    }
    for (const near of [TOULOUSE, HENDAYE, MADRID]) {
      const { rows, partials } = await search('sarago', near, [town])
      expect(rows.map((r) => r.label)).toEqual(['Sarago', 'Saragosse'])
      expect(partials.filter((list) => list[0]?.label === 'Saragosse' && list.length > 1)).toEqual([])
    }
  })

  it('offers Irun and L\'Hospitalet where their names lead elsewhere', async () => {
    for (const near of [TOULOUSE, HENDAYE]) {
      expect((await search('irun', near, [])).rows.map((r) => r.label)).toEqual(['Irun'])
    }
    const { rows } = await search('hospitalet', MADRID, [])
    expect(rows[0]).toMatchObject({ label: 'L\'Hospitalet de Llobregat', country: 'es' })
  })

  it('keeps the row of the source for a town of the home country', async () => {
    const { rows, partials } = await search('toulouse')
    expect(partials[0].map((r) => r.label)).toEqual(['Toulouse'])
    expect(rows[0]).toMatchObject({ label: 'Toulouse', sublabel: '31, Haute-Garonne, Occitanie' })
    expect(rows.filter((r) => r.label === 'Toulouse')).toHaveLength(1)
  })

  it('follows a change of language', async () => {
    overwriteGetLocale(() => 'es')
    expect((await search('saragosse')).rows[0].label).toBe('Zaragoza')
    overwriteGetLocale(() => 'en')
    expect((await search('perpinya')).rows[0].label).toBe('Perpignan')
  })

  it('still offers the town when no source answers, and says the list is partial', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }) as Response))
    const onIncomplete = vi.fn()
    const rows = await geocode.search('lisbonne', { near: TOULOUSE, onIncomplete })
    expect(rows.map((r) => r.label)).toEqual(['Lisbonne'])
    expect(onIncomplete).toHaveBeenCalledWith(['fr', 'ad', 'lu', 'pt', 'es'])
  })
})
