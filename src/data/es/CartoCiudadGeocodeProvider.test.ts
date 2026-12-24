import { afterEach, describe, expect, it, vi } from 'vitest'
import { CartoCiudadGeocodeProvider } from './CartoCiudadGeocodeProvider'

// Rows of `candidates`, recorded on 2026-12-24 and cut to the fields the
// provider reads.
const row = (address: string, muni: string, province: string, type: string, poblacion: string | null) => ({
  address, muni, province, type, poblacion, lat: 0, lng: 0,
})

function stubFetch(candidates: unknown[]) {
  const mock = vi.fn(async (input: string) => {
    const url = new URL(input, 'https://example.org')
    // Each candidate gets a point of its own, or they would pass for one place
    const at = candidates.findIndex((c) => (c as { address: string }).address === url.searchParams.get('q'))
    const body = url.pathname.endsWith('/candidates') ? candidates : { lat: 40 + at / 10, lng: -3 }
    return { ok: true, status: 200, json: async () => body } as Response
  })
  vi.stubGlobal('fetch', mock)
  return mock
}

afterEach(() => vi.unstubAllGlobals())

const search = async (query: string) =>
  (await new CartoCiudadGeocodeProvider().search(query)).map((r) => [r.label, r.sublabel, r.kind])

describe('CartoCiudadGeocodeProvider', () => {
  it('says the name of a hamlet once, then where it is', async () => {
    stubFetch([
      row('La Junquera, La Junquera (Caravaca de la Cruz)', 'Caravaca de la Cruz', 'Murcia', 'poblacion', 'La Junquera'),
    ])
    expect(await search('La Junquera')).toEqual([
      ['La Junquera', 'Caravaca de la Cruz · Murcia', 'hamlet'],
    ])
  })

  it('writes streets like the station addresses, with their town', async () => {
    stubFetch([
      row('CALLE JUNQUERA, Agüimes', 'Agüimes', 'Las Palmas', 'callejero', 'Agüimes'),
      row('PARAJE JUNQUERA (Amer)', 'Amer', 'Girona', 'callejero', null),
      row('AVENIDA ZARAGOZA, Utebo (Zaragoza)', 'Zaragoza', 'Zaragoza', 'callejero', 'Utebo'),
      row('CALLE JUNQUERA, Cádiz', 'Cádiz', 'Cádiz', 'callejero', 'Cádiz'),
    ])
    expect(await search('qqq')).toEqual([
      ['Calle Junquera, Agüimes', 'Las Palmas', 'street'],
      ['Paraje Junquera, Amer', 'Girona', 'street'],
      ['Avenida Zaragoza, Utebo', 'Zaragoza', 'street'],
      ['Calle Junquera, Cádiz', '', 'street'],
    ])
  })

  it('puts the town before the smaller places, once', async () => {
    stubFetch([
      row('Feria de Zaragoza, Feria de Zaragoza (Zaragoza)', 'Zaragoza', 'Zaragoza', 'poblacion', 'Feria de Zaragoza'),
      row('Zaragoza, Zaragoza', 'Zaragoza', 'Zaragoza', 'poblacion', 'Zaragoza'),
      row('Zaragoza, Zaragoza', 'Zaragoza', 'Zaragoza', 'Municipio', null),
      row('A Baña, A Coruña', 'A Baña', 'A Coruña', 'Municipio', null),
    ])
    expect(await search('Zaragoza')).toEqual([
      ['Zaragoza', '', 'locality'],
      ['Feria de Zaragoza', 'Zaragoza', 'hamlet'],
      ['A Baña', 'A Coruña', 'locality'],
    ])
  })

  it('leaves a point of interest already in mixed case as it is', async () => {
    stubFetch([
      row('HOSPITAL LA PAZ, Madrid', 'Madrid', 'Madrid', 'toponimo', 'Madrid'),
      row('Estación de servicio REPSOL [ZONA AEROPUERTO DE BARAJAS, T4, S/N], Madrid', 'Madrid', 'Madrid', 'toponimo', 'Madrid'),
      row('SVENSON S.L. [CALLE MAYOR 3], Madrid', 'Madrid', 'Madrid', 'toponimo', 'Madrid'),
    ])
    expect((await search('qqq')).map(([label]) => label)).toEqual([
      'Hospital La Paz, Madrid',
      'Estación de servicio REPSOL [ZONA AEROPUERTO DE BARAJAS, T4, S/N], Madrid',
      'Svenson S.l. [Calle Mayor 3], Madrid',
    ])
  })

  it('looks a place up under the address the source gave', async () => {
    const address = 'La Junquera, La Junquera (Caravaca de la Cruz)'
    const mock = stubFetch([row(address, 'Caravaca de la Cruz', 'Murcia', 'poblacion', 'La Junquera')])
    await search('La Junquera')
    const find = new URL(mock.mock.calls[1][0], 'https://example.org')
    expect(find.searchParams.get('q')).toBe(address)
  })
})
