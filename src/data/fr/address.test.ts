import { describe, expect, it } from 'vitest'
import { frenchAddress } from './address'

describe('frenchAddress', () => {
  // As the public file writes them
  it.each([
    ['80 ROUTE D ESPAGNE', "80 Route d'Espagne"],
    ['12 AVENUE DE L EUROPE', "12 Avenue de l'Europe"],
    ['28 RUE DE L’EUROPE', '28 Rue de l’Europe'],
    ['222 ROUTE DE SAINT SIMON', '222 Route de Saint Simon'],
    ['100-102 ROUTE DE SAINT-BRIEUC', '100-102 Route de Saint-Brieuc'],
    ['6 BIS RUE DU POIRIER AUX LOUPS', '6 bis Rue du Poirier aux Loups'],
    ['12BIS RUE PIE XII', '12bis Rue Pie XII'],
    ['3 RUE NOËL ANDRÉ', '3 Rue Noël André'],
    ['AVENUE RAPHAËL ALBERTI', 'Avenue Raphaël Alberti'],
    ['L ILE D OR', "L'Ile d'Or"],
    ['LE PETIT BONNEVEAU', 'Le Petit Bonneveau'],
    ['ZA DE LA BALME', 'ZA de la Balme'],
    ['CC BORDENEUVE', 'CC Bordeneuve'],
    ['ROUTE DE BOURG RN 75', 'Route de Bourg RN 75'],
    ['RD 902', 'RD 902'],
    ['D 20 LES ARCS', 'D 20 les Arcs'],
    ['N20', 'N20'],
    ['RN 86 - LES SEPT CHEMINS', 'RN 86 - Les Sept Chemins'],
    ["SAINT-CYR-L'ECOLE", "Saint-Cyr-l'Ecole"],
    ['BRIVE-LA-GAILLARDE', 'Brive-la-Gaillarde'],
    ['AUTOROUTE A10 - AIRE DE LIMOURS', 'Autoroute A10 - Aire de Limours'],
  ])('%s', (raw, printed) => {
    expect(frenchAddress(raw)).toBe(printed)
  })

  it('leaves an address typed in ordinary letters', () => {
    for (const typed of ['Route de Pau RN 21', '3 rue des ARTS', '']) expect(frenchAddress(typed)).toBe(typed)
  })
})
