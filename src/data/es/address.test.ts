import { describe, expect, it } from 'vitest'
import { brandGroup, brandIconSrc } from '../../lib/brandIcons'
import { iberianLabel, spanishBrand, withoutRepeats } from './address'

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
    ['CARRETERA NACIONAL I KM. 375', 'Carretera Nacional I km. 375'],
    ['CALLE JAUME I, S/N', 'Calle Jaume I, s/n'],
    ['CALLE JAUME I S/N', 'Calle Jaume I s/n'],
    ['AVINGUDA BERTRAN I GÜELL', 'Avinguda Bertran i Güell'],
  ])('%s', (raw, printed) => {
    expect(iberianLabel(raw)).toBe(printed)
  })

  it('leaves a label typed in ordinary letters', () => {
    for (const typed of ['Rosa de los Vientos (esq. Camino Viejo de Elche)', 'Ctra. AB-430 KM 530,3', ''])
      expect(iberianLabel(typed)).toBe(typed)
  })
})

describe('withoutRepeats', () => {
  it.each([
    ['CARRETERA CARRETERA DE SANTANDER', 'CARRETERA DE SANTANDER'],
    ['CARRETERA CTRA. ARCHENA', 'CTRA. ARCHENA'],
    ['CARRETERA CTRA.ARCHENA', 'CTRA.ARCHENA'],
    ['POLIGONO POLIGONO INDUSTRIAL PULPI', 'POLIGONO INDUSTRIAL PULPI'],
    ['CALLE CARRETERA DE MADRID, 3', 'CARRETERA DE MADRID, 3'],
    ['AVENIDA AVDA. DE LOS HUETOS', 'AVDA. DE LOS HUETOS'],
    ['CALLE C/ MAYOR, 2', 'CALLE MAYOR, 2'],
    ['CALLE C/MAYOR, 2', 'CALLE MAYOR, 2'],
    ['POLIGONO C/ IBI, S/N', 'C/ IBI, S/N'],
    ['CARRETERA C/CASTILLO, 3', 'C/CASTILLO, 3'],
    ['BULEVAR BULEVAR CIUDAD DE VICAR', 'BULEVAR CIUDAD DE VICAR'],
    ['CAMI CAMI DE SON RAPINYA', 'CAMI DE SON RAPINYA'],
    ['CARRETERA JACARILLA KM. S/N', 'CARRETERA JACARILLA S/N'],
    ['CARRETERA JACARILLA KM., S/N', 'CARRETERA JACARILLA, S/N'],
    ['CARRETERA VALVERDE DE LEGANES KM.', 'CARRETERA VALVERDE DE LEGANES'],
    ['CARRETERA N-340 KM. KM 107,32', 'CARRETERA N-340 KM 107,32'],
    ['CARRETERA N-340 KM KM. 34,5', 'CARRETERA N-340 KM. 34,5'],
    ['AVENIDA DENIA, 0', 'AVENIDA DENIA'],
    ['CARRER ALBACETE, 13, 0', 'CARRER ALBACETE, 13'],
    ['CALLE  MAYOR\t, 2', 'CALLE MAYOR , 2'],
    ['CTRA.ELDA-MONOVAR KM 13 KM. 13', 'CTRA.ELDA-MONOVAR KM 13'],
    ['CARRETERA N-340 KM. 7,8, KM 7,8', 'CARRETERA N-340 KM. 7,8'],
  ])('%s', (filed, once) => {
    expect(withoutRepeats(filed)).toBe(once)
  })

  it('leaves a street called after a kind of road, and two kilometres', () => {
    for (const address of [
      'CALLE RONDA, 4',
      'CALLE CAMINO, 2',
      'CALLE CAMINO 2',
      'CALLE CARRETERA S/N',
      'CALLE CARRETERAS DEL SUR, 1',
      'AVENIDA AVIACION, 5',
      'CALLE POLO, 1',
      'CARRETERA A-1 KM 7,0',
      'CARRETERA A-1 KM. 10',
      'CARRETERA A-1, KM, 12',
      'CARRETERA A-1 KM 13 KM 130',
      'CARRETERA A-1 KM 13 KM 13,5',
    ])
      expect(withoutRepeats(address)).toBe(address)
  })
})

describe('spanishBrand', () => {
  // As the public file writes them
  it.each([
    ['BP', 'BP'],
    ['BP EL SAPO-ALCOBENDAS', 'BP El Sapo-Alcobendas'],
    ['REPSOL', 'Repsol'],
    ['DST', 'DST'],
    ['HVR ENERGY', 'HVR Energy'],
    ['GM OIL', 'GM Oil'],
    ['E.LECLERC', 'E.Leclerc'],
    ['A&B', 'A&B'],
    ['E.S. EL ALAMO, S.L.', 'E.S. El Alamo'],
    ['E.S. EL VALLE (AGLA)', 'E.S. El Valle (Agla)'],
    ['ALCAMPO S.A.', 'Alcampo'],
    ['ARTEA OIL , S.A.', 'Artea Oil'],
    ['SUMINISTROS AGROBUREBA, SL', 'Suministros Agrobureba'],
    ['GASOLPOP,S.L.', 'Gasolpop'],
    ['BP OIL ESPAÑA S.A.U', 'BP Oil España'],
    ['AGRO-OLIVARERA DE LA CABEZA, S. C. A.', 'Agro-Olivarera de la Cabeza'],
    ['DIDAYMAZ S.COOP.', 'Didaymaz'],
  ])('%s', (raw, printed) => {
    expect(spanishBrand(raw)).toBe(printed)
  })

  it('keeps a name that only looks like a company form', () => {
    expect(spanishBrand('S.L.')).toBe('S.L.')
    expect(spanishBrand('DISA')).toBe('Disa')
    expect(spanishBrand('LAS PALMERAS')).toBe('Las Palmeras')
  })

  it('leaves each name in its group, with its logo', () => {
    const groups = ['BP EL SAPO-ALCOBENDAS', 'ALCAMPO S.A.', 'E.S. EL ALAMO, S.L.', 'HVR ENERGY'].map(spanishBrand).map(brandGroup)
    expect(groups).toEqual(['BP', 'Alcampo', 'independent', 'independent'])
    expect(brandIconSrc(spanishBrand('ALCAMPO S.A.'))).toBe(brandIconSrc('Alcampo'))
  })
})
