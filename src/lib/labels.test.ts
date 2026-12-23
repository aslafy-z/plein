import { describe, expect, it } from 'vitest'
import { placeSublabel, serviceLabel, serviceList, serviceTagLabel, stopHoursLabel } from './labels'
import { SERVICE_TAGS, type GeocodeResult } from '../data/types'

// No locale is set, so the assertions read the base locale (French).

const at = (extra: Partial<GeocodeResult>): GeocodeResult => ({
  label: 'Somewhere',
  sublabel: '',
  point: { lat: 42.5, lng: 1.5 },
  kind: 'locality',
  ...extra,
})

describe('placeSublabel', () => {
  it('passes a source-written sublabel straight through', () => {
    expect(placeSublabel(at({ label: 'Toulouse', sublabel: 'Haute-Garonne' }))).toBe('Haute-Garonne')
  })

  it('names the country the Andorran flux leaves out', () => {
    expect(placeSublabel(at({ label: 'el Pas de la Casa', sublabel: 'Encamp', country: 'ad' })))
      .toBe('Andorre · Encamp')
  })

  it('falls back to the country alone when the parish adds nothing', () => {
    expect(placeSublabel(at({ label: 'Encamp', sublabel: '', country: 'ad' }))).toBe('Andorre')
  })
})

describe('serviceTagLabel', () => {
  it('names every tag, so a new one cannot reach the UI unlabelled', () => {
    for (const tag of SERVICE_TAGS) expect(serviceTagLabel(tag)).toBeTruthy()
  })

  it('spells AdBlue the way the product chip does', () => {
    // The tag and the product id are the same word — one catalog entry, and
    // the filter pill must not drift from the fiche chip
    expect(serviceTagLabel('adBlue')).toBe('AdBlue')
    expect(serviceLabel('adBlue')).toBe('AdBlue')
  })
})

describe('serviceList', () => {
  it('says each idea once, in the words of the app', () => {
    const published = [
      'Boutique alimentaire',
      'Boutique non alimentaire',
      'Lavage automatique',
      'Lavage manuel',
      'Vente de gaz domestique (Butane, Propane)',
    ]
    expect(serviceList(published).map((s) => s.label)).toEqual([
      'Boutique',
      'Lavage auto',
      'Lavage manuel',
      'Butane, propane',
    ])
  })

  it('leaves a service it does not know as published', () => {
    expect(serviceList(['Piste poids lourds'])).toEqual([
      { id: 'Piste poids lourds', label: 'Piste poids lourds' },
    ])
  })
})

describe('stopHoursLabel', () => {
  it('says whether the stop is open when the trip gets there', () => {
    const at = 21 * 60 + 5
    expect(stopHoursLabel({ open: true, kind: 'open24h' }, at)).toMatch(/^Ouvert à votre arrivée \(≈ 21\D+05\)$/)
    expect(stopHoursLabel({ open: true, kind: 'openUntil', atMinutes: 1320 }, at)).toMatch(/^Ouvert .*ferme à 22/)
    expect(stopHoursLabel({ open: false, kind: 'opensAt', atMinutes: 1380 }, at)).toMatch(/^Fermé .*ouvre à 23/)
    expect(stopHoursLabel({ open: false, kind: 'closed' }, at)).toMatch(/^Fermé à votre arrivée/)
    expect(stopHoursLabel({ open: false, kind: 'closedToday' }, at)).toMatch(/^Fermé à votre arrivée/)
  })
})
