import { describe, expect, it } from 'vitest'
import { distinctNames, streetOf } from './stationNames'

describe('streetOf', () => {
  // As the French file writes them
  it.each([
    ['55 BOULEVARD DE SUISSE', '55', 'Bd de Suisse'],
    ['138 bis Route de Seysses', '138 bis', 'Rte de Seysses'],
    ['80 ROUTE D ESPAGNE', '80', 'Rte d Espagne'],
    ["Route d'Albi - RN 88", '', "Rte d'Albi"],
    ['168 Avenue des États-Unis', '168', 'Av. des États-Unis'],
    ['53 Av. Tolosane', '53', 'Av. Tolosane'],
    ['2 Allée Émile Zola', '2', 'Allée Émile Zola'],
    ['36 route de bayonne', '36', 'Rte de Bayonne'],
    ['CENTRE COMMERCIAL BORDENEUVE', '', 'Centre Commercial Bordeneuve'],
    ['RD 902', '', 'RD 902'],
    ['Avenida De La Paz, 12', '', 'Av. de la Paz, 12'],
    // As the Spanish addresses are written once read
    ['Carretera Nacional I km. 236', '', 'Carretera Nacional I km. 236'],
    ['Calle Alcalde Martin Cobos en Burgos', '', 'Calle Alcalde Martin Cobos en Burgos'],
    ['Avinguda Bertran i Güell s/n', '', 'Av. Bertran i Güell s/n'],
    ['', '', ''],
  ])('%s', (address, number, street) => {
    expect(streetOf(address)).toEqual({ number, street })
  })
})

describe('distinctNames', () => {
  const s = (id: string, name: string, address: string, city = 'Toulouse') => ({ id, name, address, city })

  it('gives the street to the stations that share a name, and leaves the others', () => {
    const names = distinctNames([
      s('a', 'Esso · Toulouse', '138 Avenue de Fronton'),
      s('b', 'Esso · Toulouse', '68 ROUTE DE REVEL'),
      s('c', 'Avia · Toulouse', '2 Allée Émile Zola'),
      s('d', 'Esso · Blagnac', 'RD 902', 'Blagnac'),
    ])
    expect([...names]).toEqual([
      ['a', 'Esso · Av. de Fronton'],
      ['b', 'Esso · Rte de Revel'],
    ])
  })

  it('adds the number when they are on the same street', () => {
    const names = distinctNames([
      s('a', 'Total Access · Toulouse', '55 BOULEVARD DE SUISSE'),
      s('b', 'Total Access · Toulouse', '103 Boulevard de Suisse'),
    ])
    expect([...names.values()]).toEqual(['Total Access · 55 Bd de Suisse', 'Total Access · 103 Bd de Suisse'])
  })

  it('knows a town and a street under another spelling', () => {
    const names = distinctNames([
      s('a', 'Esso · Portet-Sur-Garonne', '43 AVENUE DES AEROSTIERS', 'Portet-sur-Garonne'),
      s('b', 'Esso · Portet-Sur-Garonne', '23 Avenue des Aérostiers', 'Portet-sur-Garonne'),
    ])
    expect([...names.values()]).toEqual(['Esso · 43 Av. des Aerostiers', 'Esso · 23 Av. des Aérostiers'])
  })

  it('keeps the name of a station without an address, or loaded twice', () => {
    expect(distinctNames([s('a', 'BP · Andorra', ''), s('b', 'BP · Andorra', '')]).size).toBe(0)
    const twice = s('a', 'Esso · Toulouse', '1 Rue X')
    expect(distinctNames([twice, twice]).size).toBe(0)
  })
})
