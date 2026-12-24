import { afterEach, describe, expect, it, vi } from 'vitest'
import { BAN_ANSWERS, BAN_TOWNS } from './banAnswers.testdata'
import { BanGeocodeProvider } from './BanGeocodeProvider'

const feature = (label: string, type: string, extra: Record<string, unknown> = {}) => ({
  properties: { label, type, context: '64, Pyrénées-Atlantiques, Nouvelle-Aquitaine', ...extra },
  geometry: { coordinates: [-1.466564, 43.488544] },
})

function stubFetch(features: unknown[]) {
  const mock = vi.fn(
    async (_url: string) => ({ ok: true, status: 200, json: async () => ({ features }) }) as Response,
  )
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => {
  vi.unstubAllGlobals()
})

const provider = new BanGeocodeProvider()

describe('BanGeocodeProvider', () => {
  it('asks the address index of the Géoplateforme geocoder', async () => {
    const mock = stubFetch([])
    await provider.search('bayonne')
    const url = String(mock.mock.calls[0][0])
    expect(url).toContain('/geocodage/search?')
    expect(url).toContain('q=bayonne')
    expect(url).toContain('index=address')
  })

  it('does not query on a query too short to mean anything', async () => {
    const mock = stubFetch([])
    expect(await provider.search('ba')).toEqual([])
    expect(mock).not.toHaveBeenCalled()
  })

  it('ranks the town above its streets and house numbers', async () => {
    stubFetch([
      feature('12 Rue de Bayonne 31300 Toulouse', 'housenumber'),
      feature('Rue de Bayonne 31300 Toulouse', 'street'),
      feature('Bayonne', 'municipality'),
    ])
    const out = await provider.search('bayonne')
    expect(out.map((r) => r.kind)).toEqual(['locality', 'street', 'address'])
    expect(out[0]).toEqual({
      label: 'Bayonne',
      sublabel: '64, Pyrénées-Atlantiques, Nouvelle-Aquitaine',
      point: { lat: 43.488544, lng: -1.466564 },
      kind: 'locality',
    })
  })

  it('reports a refusal instead of pretending the search found nothing', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }) as Response),
    )
    await expect(provider.search('bayonne')).rejects.toThrow(/503/)
  })
})

describe('the towns asked for on their own', () => {
  /** The recorded answers, or a refusal of the towns alone */
  const stubBoth = (query: string, townsAnswer = true) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const towns = String(url).includes('type=municipality')
        const features = (towns ? BAN_TOWNS : BAN_ANSWERS)[query]
        const ok = !towns || townsAnswer
        return { ok, status: ok ? 200 : 503, json: async () => ({ features }) } as Response
      }),
    )

  it.each([
    ['mont saint michel', 'Le Mont-Saint-Michel'],
    ['puy en velay', 'Le Puy-en-Velay'],
    ['touquet', 'Le Touquet-Paris-Plage'],
    ['toul', 'Toul'],
  ])('answers « %s » with %s first', async (query, town) => {
    stubBoth(query)
    const [first] = await provider.search(query)
    expect([first.label, first.kind]).toEqual([town, 'locality'])
  })

  it('leaves out the towns that say only a part of the text, and the doubles', async () => {
    stubBoth('mont saint michel')
    const labels = (await provider.search('mont saint michel')).map((r) => r.label)
    expect(labels).not.toContain('Saint-Michel')
    stubBoth('toul')
    expect((await provider.search('toul')).filter((r) => r.label === 'Toul')).toHaveLength(1)
  })

  it('does without them when that request fails', async () => {
    stubBoth('puy en velay', false)
    expect(await provider.search('puy en velay')).toHaveLength(12)
  })
})

describe('a town and its namesakes, as the BAN answers them', () => {
  const search = async (query: string) => {
    stubFetch(BAN_ANSWERS[query])
    return provider.search(query)
  }

  it.each([
    ['st malo', 'Saint-Malo'],
    ['ste maxime', 'Sainte-Maxime'],
    ['st etienne', 'Saint-Étienne'],
    ['31000', 'Toulouse'],
  ])('answers « %s » with %s first', async (query, town) => {
    const [first] = await search(query)
    expect([first.label, first.kind]).toEqual([town, 'locality'])
  })

  it('puts the hamlets after the town, and the streets after them', async () => {
    const out = await search('st malo')
    expect(out.slice(0, 6).map((r) => [r.label, r.kind])).toEqual([
      ['Saint-Malo', 'locality'],
      ['Saint-Malo 56800 Loyat', 'hamlet'],
      ['Saint Malo 35620 Teillay', 'hamlet'],
      ['Route de St-Malo 61210 Putanges-le-Lac', 'street'],
      ['Allée de St Malo 29180 Guengat', 'street'],
      ['Rue de St Malo 22270 Jugon-les-Lacs', 'street'],
    ])
    expect(out.map((r) => r.label)).toContain('Rue Saint-Malo 29200 Brest')
  })

  it('keeps a full address first', async () => {
    const [first] = await search('12 rue st malo rennes')
    expect([first.label, first.kind]).toEqual(['12 Rue de Saint-Malo 35000 Rennes', 'address'])
  })

  it('does not show the postcode of a town', async () => {
    const [toulouse] = await search('31000')
    expect(toulouse.sublabel).toBe('31, Haute-Garonne, Occitanie')
  })
})
