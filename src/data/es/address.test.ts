import { describe, expect, it } from 'vitest'
import { iberianLabel } from './address'

describe('iberianLabel', () => {
  // As the public files write them
  it.each([
    ['CALLE PUIG DE SANTA MARIA, 4', 'Calle Puig de Santa Maria, 4'],
    ['AVENIDA PIO XII, S/N', 'Avenida Pio XII, s/n'],
    ['CV-35 KM 51,1', 'CV-35 km 51,1'],
    ['N-322 (CORDOBA-VALENCIA) km 399', 'N-322 (Cordoba-Valencia) km 399'],
    ['CARRETERA N-VI KM. 582', 'Carretera N-VI km. 582'],
    ['CARRETERA N-430 BADAJOZ A VALENCIA KM. 594', 'Carretera N-430 Badajoz a Valencia km. 594'],
    ['POLIGONO EL CAMPILLO A, 2', 'Poligono El Campillo A, 2'],
    ['AVENIDA MARQUES DE LA VEGA', 'Avenida Marques de la Vega'],
    ["CARRETERA L'ARRABASSADA", "Carretera L'Arrabassada"],
    ["CARRER DE L'HOSPITAL", "Carrer de l'Hospital"],
    ["CALLE TURO D'EN BRUGUET, 2", "Calle Turo d'en Bruguet, 2"],
    ['AVENIDA 11 DE SETEMBRE, 1', 'Avenida 11 de Setembre, 1'],
    ['CALLE POZO (EL), 106', 'Calle Pozo (El), 106'],
    ['PLENERGY - VILA NOVA DE GAIA III', 'Plenergy - Vila Nova de Gaia III'],
    ['TORRES E DIAS LDA', 'Torres e Dias Lda'],
    ['EN 125, URBANIZAÇÃO COVAS DE AREIA', 'EN 125, Urbanização Covas de Areia'],
    ['BP RESTELO', 'BP Restelo'],
    ['E.S. SRA DA HORA', 'E.S. Sra da Hora'],
  ])('%s', (raw, printed) => {
    expect(iberianLabel(raw)).toBe(printed)
  })

  it('leaves a label typed in ordinary letters', () => {
    for (const typed of ['Rosa de los Vientos (esq. Camino Viejo de Elche)', 'Ctra. AB-430 KM 530,3', ''])
      expect(iberianLabel(typed)).toBe(typed)
  })
})
