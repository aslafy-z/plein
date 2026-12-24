import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { getLocale, overwriteGetLocale } from '../paraglide/runtime.js'
import { arrivalTimeLabel, openStatusLabel, openStatusShort, placeSublabel, serviceLabel, serviceList, serviceTagLabel, stopHoursLabel } from './labels'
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
  it('names a country without prices, and the region when there is one', () => {
    expect(placeSublabel(at({ label: 'Munich', sublabel: '', abroad: 'DE' }))).toBe('Allemagne')
    expect(placeSublabel(at({ label: 'Neustadt', sublabel: 'Hesse', abroad: 'DE' }))).toBe('Allemagne · Hesse')
  })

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

  it('names France under a town the app names itself', () => {
    expect(placeSublabel(at({ label: 'Perpinyà', sublabel: '', country: 'fr' }))).toBe('France')
  })

  it('names Spain only when the province adds nothing', () => {
    expect(placeSublabel(at({ label: 'Utebo', sublabel: 'Zaragoza', country: 'es' }))).toBe('Zaragoza')
    expect(placeSublabel(at({ label: 'Zaragoza', sublabel: '', country: 'es' }))).toBe('Espagne')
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
  const locale = getLocale()
  afterEach(() => overwriteGetLocale(() => locale))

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

  it('translates every service the French source publishes', () => {
    // The values of its `services_service` facet
    const published = [
      'Boutique alimentaire',
      'Boutique non alimentaire',
      'Carburant additivé',
      "Vente d'additifs carburants",
      'Station de gonflage',
      'Lavage automatique',
      'Lavage manuel',
      'Vente de gaz domestique (Butane, Propane)',
      'Automate CB 24/24',
      'Piste poids lourds',
      'DAB (Distributeur automatique de billets)',
      'Toilettes publiques',
      'Relais colis',
      'Restauration à emporter',
      'Laverie',
      'Location de véhicule',
      'Wifi',
      'Services réparation / entretien',
      'Restauration sur place',
      'Bornes électriques',
      'Vente de fioul domestique',
      'Vente de pétrole lampant',
      'Espace bébé',
      'Bar',
      'Douches',
      'Aire de camping-cars',
      'GNV',
    ]
    overwriteGetLocale(() => 'en')
    const english = published.map(serviceLabel)
    // « Bar » is the one word both languages share
    expect(published.filter((p, i) => english[i] === p)).toEqual(['Bar'])
    expect(new Set(english).size).toBe(published.length - 2)
  })

  it('leaves a service it does not know as published', () => {
    expect(serviceList(['Station de lavage pour chiens'])).toEqual([
      { id: 'Station de lavage pour chiens', label: 'Station de lavage pour chiens' },
    ])
  })
})

describe('openStatusLabel', () => {
  const locale = getLocale()
  afterEach(() => overwriteGetLocale(() => locale))

  it('tells the time of day the way each language does', () => {
    const said = (l: typeof locale, atMinutes: number) => {
      overwriteGetLocale(() => l)
      // English sets AM and PM off with a narrow no-break space
      return openStatusLabel({ open: false, kind: 'opensAt', atMinutes }).replace(/\u202f/g, ' ')
    }
    const at = [6 * 60 + 30, 22 * 60, 25 * 60]
    expect(at.map((t) => said('fr', t))).toEqual([
      'Fermé · ouvre à 6:30',
      'Fermé · ouvre à 22:00',
      'Fermé · ouvre à 1:00',
    ])
    expect(at.map((t) => said('en', t))).toEqual([
      'Closed · opens at 6:30 AM',
      'Closed · opens at 10:00 PM',
      'Closed · opens at 1:00 AM',
    ])
    // One o'clock is singular
    expect(at.map((t) => said('es', t))).toEqual([
      'Cerrado · abre a las 6:30',
      'Cerrado · abre a las 22:00',
      'Cerrado · abre a la 1:00',
    ])
    expect(at.map((t) => said('ca', t))).toEqual([
      'Tancat · obre a les 6:30',
      'Tancat · obre a les 22:00',
      'Tancat · obre a la 1:00',
    ])
    expect(at.map((t) => said('pt', t))).toEqual([
      'Fechado · abre às 6:30',
      'Fechado · abre às 22:00',
      'Fechado · abre à 1:00',
    ])
  })
})

describe('stopHoursLabel', () => {
  it('says a public holiday in place of the hours of the week', () => {
    const holiday = { open: true, kind: 'openUntil', atMinutes: 1320, holiday: true } as const
    expect(openStatusShort(holiday)).toBe('jour férié')
    expect(openStatusLabel(holiday)).toMatch(/^Jour férié · d'habitude jusqu'à 22/)
    expect(openStatusLabel({ ...holiday, open: false, kind: 'opensAt' })).toMatch(/^Jour férié · ouvre d'habitude à 22/)
    expect(openStatusLabel({ ...holiday, kind: 'open' })).toBe('Jour férié')
    expect(stopHoursLabel(holiday, '10:20')).toMatch(/^Jour férié à votre arrivée \(≈\u00a010:20\)$/)
    expect(stopHoursLabel({ ...holiday, open: false, kind: 'opensAt' }, '05:00')).toMatch(/^Fermé à votre arrivée \(≈\u00a005:00\)$/)
  })

  it('says whether the stop is open when the trip gets there', () => {
    const at = '21:05'
    expect(stopHoursLabel({ open: true, kind: 'open24h' }, at)).toMatch(/^Ouvert à votre arrivée \(≈\u00a021:05\)$/)
    expect(stopHoursLabel({ open: true, kind: 'openUntil', atMinutes: 1320 }, at)).toMatch(/^Ouvert .*ferme à 22/)
    expect(stopHoursLabel({ open: false, kind: 'opensAt', atMinutes: 1380 }, at)).toMatch(/^Fermé .*ouvre à 23/)
    expect(stopHoursLabel({ open: false, kind: 'closed' }, at)).toMatch(/^Fermé à votre arrivée/)
    expect(stopHoursLabel({ open: false, kind: 'closedToday' }, at)).toMatch(/^Fermé à votre arrivée/)
  })
})

describe('arrivalTimeLabel', () => {
  // A phone in Madrid, an hour ahead of Lisbon
  beforeAll(() => {
    vi.stubEnv('TZ', 'Europe/Madrid')
  })
  afterAll(() => {
    vi.unstubAllEnvs()
  })
  const utc = (s: string) => Date.parse(`2027-01-${s}Z`)
  const label = (at: string, zone: string | undefined, now: string) => arrivalTimeLabel(utc(at), zone, utc(now))

  it('reads the clock of the place', () => {
    expect(label('05T17:30', 'Europe/Lisbon', '05T10:00')).toBe('17:30')
    expect(label('05T17:30', 'Europe/Madrid', '05T10:00')).toBe('18:30')
    expect(label('05T17:30', undefined, '05T10:00')).toBe('18:30')
  })

  it('names the day when it is not today', () => {
    expect(label('06T01:10', undefined, '05T20:00')).toBe('demain\u00a02:10')
    expect(label('07T01:10', undefined, '05T20:00')).toBe('jeu.\u00a02:10')
  })

  it('goes by the date there, against the date here', () => {
    // 23:30 in Lisbon, already the 6th on the phone
    expect(label('05T23:30', 'Europe/Lisbon', '05T21:00')).toBe('23:30')
    // Past midnight on the phone, still the day before in Lisbon
    expect(label('05T23:50', 'Europe/Lisbon', '05T23:10')).toBe('mar.\u00a023:50')
    expect(label('06T00:10', 'Europe/Lisbon', '05T21:00')).toBe('demain\u00a00:10')
  })
})
