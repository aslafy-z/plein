import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  FrStationsProvider,
  deriveTags,
  frDatasetId,
  parseClock,
  parseCoords,
  parseOpeningHours,
  parsePrices,
  parsePriceField,
  parseServices,
  parseFluxTimestamp,
  parseOutages,
} from './FrStationsProvider';
import type { GeoPoint } from '../../lib/geo';
import { haversineKm, nearestOnPolyline } from '../../lib/geo';

// The gouv flux is schema-loose: the same column arrives as a number, a
// string, a JSON string or not at all, depending on the record. These pin the
// shapes seen on the live endpoint (`npm run verify:live`) so a parser
// regression fails in CI instead of silently emptying the map.

describe('parseCoords', () => {
  it('reads the lon/lat pair of the geom object', () => {
    expect(parseCoords({ geom: { lon: 1.4442, lat: 43.6045 } })).toEqual({
      lat: 43.6045,
      lng: 1.4442,
    });
  });

  it('reads GeoJSON coordinates, nested or flat, in lon/lat order', () => {
    expect(parseCoords({ geom: { geometry: { coordinates: [1.4442, 43.6045] } } })).toEqual({
      lat: 43.6045,
      lng: 1.4442,
    });
    expect(parseCoords({ geom: { coordinates: ['1.4442', '43.6045'] } })).toEqual({
      lat: 43.6045,
      lng: 1.4442,
    });
  });

  it('falls back to the flat latitude/longitude columns', () => {
    expect(parseCoords({ latitude: '43.6045', longitude: '1.4442' })).toEqual({
      lat: 43.6045,
      lng: 1.4442,
    });
  });

  it('falls back to the flat columns when geom carries nothing usable', () => {
    expect(parseCoords({ geom: {}, latitude: 43.6045, longitude: 1.4442 })).toEqual({
      lat: 43.6045,
      lng: 1.4442,
    });
    expect(parseCoords({ geom: { coordinates: [1.4442] }, latitude: 43.6045, longitude: 1.4442 })).toEqual(
      { lat: 43.6045, lng: 1.4442 },
    );
  });

  it('rescales the ×1e5 flat coordinates of the raw flux', () => {
    const p = parseCoords({ latitude: 4574060, longitude: 494330 });
    expect(p?.lat).toBeCloseTo(45.7406, 6);
    expect(p?.lng).toBeCloseTo(4.9433, 6);
  });

  it('rescales a negative longitude with the latitude', () => {
    const p = parseCoords({ latitude: '4832000', longitude: '-176000' });
    expect(p?.lat).toBeCloseTo(48.32, 6);
    expect(p?.lng).toBeCloseTo(-1.76, 6);
  });

  it('leaves an already-decimal pair alone', () => {
    // Only |lat| > 90 triggers the rescale — a plausible pair must not move
    expect(parseCoords({ latitude: 45.7406, longitude: 4.9433 })).toEqual({
      lat: 45.7406,
      lng: 4.9433,
    });
  });

  it('rejects anything still out of range after the rescale', () => {
    expect(parseCoords({ latitude: 999999999, longitude: 1 })).toBe(null);
    expect(parseCoords({ latitude: 45.7406, longitude: 999 })).toBe(null);
  });

  it('returns null when neither shape supplies a pair', () => {
    expect(parseCoords({})).toBe(null);
    expect(parseCoords({ latitude: 43.6045 })).toBe(null);
    expect(parseCoords({ latitude: 'n/a', longitude: 'n/a' })).toBe(null);
  });
});

describe('parsePriceField', () => {
  it('parses a JSON string holding an array', () => {
    expect(
      parsePriceField('[{"@nom":"Gazole","@valeur":"1.789","@maj":"2026-07-19T05:00:00"}]'),
    ).toEqual([{ name: 'Gazole', value: 1.789, maj: '2026-07-19T05:00:00' }]);
  });

  it('wraps a lone object, whether JSON-encoded or already parsed', () => {
    const expected = [{ name: 'SP98', value: 1.929, maj: undefined }];
    expect(parsePriceField('{"@nom":"SP98","@valeur":1.929}')).toEqual(expected);
    expect(parsePriceField({ '@nom': 'SP98', '@valeur': 1.929 })).toEqual(expected);
  });

  it('accepts the unprefixed field names', () => {
    expect(parsePriceField([{ nom: 'E85', valeur: '0,789', maj: '2026-07-19' }])).toEqual([
      { name: 'E85', value: 0.789, maj: '2026-07-19' },
    ]);
  });

  it('prefers the @-prefixed name over the bare one', () => {
    expect(parsePriceField([{ '@nom': 'Gazole', nom: 'SP95', '@valeur': 1.7 }])).toEqual([
      { name: 'Gazole', value: 1.7, maj: undefined },
    ]);
  });

  it('drops entries missing a name or a value', () => {
    expect(parsePriceField([{ '@valeur': 1.7 }, { '@nom': 'Gazole' }, null, 'Gazole', 3])).toEqual(
      [],
    );
  });

  it('returns nothing for an empty, absent or malformed field', () => {
    expect(parsePriceField('')).toEqual([]);
    expect(parsePriceField('   ')).toEqual([]);
    expect(parsePriceField(undefined)).toEqual([]);
    expect(parsePriceField('{not json')).toEqual([]);
    expect(parsePriceField(42)).toEqual([]);
  });
});

describe('parseFluxTimestamp', () => {
  it('reads the ODS « +00:00 » stamp as the Paris wall clock it really is', () => {
    // Winter: Paris is UTC+1
    expect(parseFluxTimestamp('2026-11-08T00:01:00+00:00')).toBe('2026-11-07T23:01:00.000Z');
    // Summer: Paris is UTC+2
    expect(parseFluxTimestamp('2026-07-19T05:00:00+00:00')).toBe('2026-07-19T03:00:00.000Z');
  });

  it('reads the zoneless XML / prix-field form the same way', () => {
    expect(parseFluxTimestamp('2026-11-08 00:01:00')).toBe('2026-11-07T23:01:00.000Z');
    expect(parseFluxTimestamp('2026-07-19T05:00')).toBe('2026-07-19T03:00:00.000Z');
    // A bare day is midnight in Paris
    expect(parseFluxTimestamp('2026-07-19')).toBe('2026-07-18T22:00:00.000Z');
  });

  it('keeps the digits whatever offset the instant is rendered in', () => {
    // The same mislabelled instant, asked for with timezone=Europe/Paris
    expect(parseFluxTimestamp('2026-11-08T01:01:00+01:00')).toBe('2026-11-07T23:01:00.000Z');
  });

  it('lands each side of the DST switches on the right offset', () => {
    // 2026-03-29: 02:00 CET jumps to 03:00 CEST
    expect(parseFluxTimestamp('2026-03-29 01:30:00')).toBe('2026-03-29T00:30:00.000Z');
    expect(parseFluxTimestamp('2026-03-29 03:30:00')).toBe('2026-03-29T01:30:00.000Z');
    // 2026-10-25: 03:00 CEST falls back to 02:00 CET
    expect(parseFluxTimestamp('2026-10-25 01:30:00')).toBe('2026-10-24T23:30:00.000Z');
    expect(parseFluxTimestamp('2026-10-25 03:30:00')).toBe('2026-10-25T02:30:00.000Z');
  });

  it('returns undefined for an absent or unreadable stamp', () => {
    expect(parseFluxTimestamp(undefined)).toBeUndefined();
    expect(parseFluxTimestamp('')).toBeUndefined();
    expect(parseFluxTimestamp('hier')).toBeUndefined();
    expect(parseFluxTimestamp(null)).toBeUndefined();
  });
});

describe('parsePrices', () => {
  it('reads the per-fuel columns with their update stamps', () => {
    expect(
      parsePrices({
        gazole_prix: '1.789',
        // ODS renders the Paris wall clock as UTC: 05:00 in July is 03:00Z
        gazole_maj: '2026-07-19T05:00:00+00:00',
        sp98_prix: 1.929,
        e10_prix: null,
      }),
    ).toEqual({
      diesel: { value: 1.789, updatedAt: '2026-07-19T03:00:00.000Z' },
      unleaded98: { value: 1.929, updatedAt: undefined },
    });
  });

  it('clamps to a plausible €/L range', () => {
    // 0.5 … 3.5 €/L — a 0 or a centime-denominated 178.9 is not a price
    expect(parsePrices({ gazole_prix: 0, sp98_prix: 178.9, e10_prix: 0.49, sp95_prix: 3.51 })).toEqual(
      {},
    );
    expect(parsePrices({ gazole_prix: 0.5, sp98_prix: 3.5 })).toEqual({
      diesel: { value: 0.5, updatedAt: undefined },
      unleaded98: { value: 3.5, updatedAt: undefined },
    });
  });

  it('falls back to the aggregated prix field when no column has a price', () => {
    expect(
      parsePrices({
        prix: '[{"@nom":"Gazole","@valeur":"1.789"},{"@nom":"SP95-E10","@valeur":"1.849"},' +
          '{"@nom":"SP98","@valeur":"1.929"},{"@nom":"GPLc","@valeur":"0.999"}]',
      }),
    ).toEqual({
      diesel: { value: 1.789, updatedAt: undefined },
      e10: { value: 1.849, updatedAt: undefined },
      unleaded98: { value: 1.929, updatedAt: undefined },
      lpg: { value: 0.999, updatedAt: undefined },
    });
  });

  it('ignores the prix field as soon as one column answered', () => {
    expect(
      parsePrices({
        gazole_prix: 1.789,
        prix: '[{"@nom":"SP98","@valeur":"1.929"}]',
      }),
    ).toEqual({ diesel: { value: 1.789, updatedAt: undefined } });
  });

  it('clamps the prix fallback too, and keeps the first reading of a fuel', () => {
    expect(
      parsePrices({
        prix: [
          { '@nom': 'Gazole', '@valeur': 1.789 },
          { '@nom': 'Gazole excellium', '@valeur': 1.999 },
          { '@nom': 'SP95', '@valeur': 178.9 },
        ],
      }),
    ).toEqual({ diesel: { value: 1.789, updatedAt: undefined } });
  });

  it('returns nothing when the record carries no price at all', () => {
    expect(parsePrices({})).toEqual({});
    expect(parsePrices({ prix: '[]' })).toEqual({});
  });
});

describe('parseOutages', () => {
  // Shapes from the live dataset (Toulouse, 2026-11-07)
  it('reads the temporary outages off the per-fuel columns, Paris time', () => {
    expect(
      parseOutages(
        {
          gazole_rupture_type: 'temporaire',
          gazole_rupture_debut: '2026-11-07T23:58:52+00:00',
          e10_rupture_type: 'temporaire',
          e10_rupture_debut: '2026-11-07T12:07:47+00:00',
          sp95_rupture_type: 'definitive',
          sp95_rupture_debut: '2022-03-01T21:39:12+00:00',
          sp98_rupture_type: null,
          e85_rupture_type: null,
          gplc_rupture_type: null,
        },
        {},
      ),
    ).toEqual({
      diesel: { since: '2026-11-07T22:58:52.000Z' },
      e10: { since: '2026-11-07T11:07:47.000Z' },
    });
  });

  it('keeps an outage without a start date', () => {
    expect(parseOutages({ gplc_rupture_type: 'temporaire' }, {})).toEqual({
      lpg: { since: undefined },
    });
  });

  it('lets a published price win over an outage on the same fuel', () => {
    expect(
      parseOutages(
        { gazole_rupture_type: 'temporaire', e85_rupture_type: 'temporaire' },
        { diesel: { value: 1.789 } },
      ),
    ).toEqual({ e85: { since: undefined } });
  });

  it('falls back to the raw rupture list, latest entry per fuel', () => {
    const rupture = JSON.stringify([
      { '@nom': 'Gazole', '@id': '1', '@debut': '2019-09-12 19:42:53', '@fin': '', '@type': 'definitive' },
      { '@nom': 'Gazole', '@id': '1', '@debut': '2026-11-03 17:44:31', '@fin': '', '@type': 'temporaire' },
      { '@nom': 'SP98', '@id': '6', '@debut': '2026-10-01 08:00:00', '@fin': '', '@type': 'temporaire' },
      { '@nom': 'SP98', '@id': '6', '@debut': '2026-11-01 08:00:00', '@fin': '', '@type': 'definitive' },
      { '@nom': 'E85', '@id': '3', '@debut': '2011-08-16 16:54:00', '@fin': '', '@type': '' },
      { '@nom': 'GPLc', '@id': '4', '@debut': '2026-11-01 08:00:00', '@fin': '2026-11-02 08:00:00', '@type': 'temporaire' },
    ]);
    expect(parseOutages({ rupture }, {})).toEqual({
      diesel: { since: '2026-11-03T16:44:31.000Z' },
    });
  });

  it('returns undefined when nothing is out of stock', () => {
    expect(parseOutages({}, {})).toBeUndefined();
    expect(parseOutages({ gazole_rupture_type: null, rupture: null }, {})).toBeUndefined();
    expect(parseOutages({ rupture: '{not json' }, {})).toBeUndefined();
  });
});

describe('parseServices', () => {
  it('splits the `//`-joined form', () => {
    expect(parseServices({ services: 'Boutique alimentaire//Lavage automatique// Gonflage ' })).toEqual(
      ['Boutique alimentaire', 'Lavage automatique', 'Gonflage'],
    );
  });

  it('reads the {"service":[…]} JSON string', () => {
    expect(parseServices({ services: '{"service":["Boutique alimentaire","Lavage automatique"]}' })).toEqual(
      ['Boutique alimentaire', 'Lavage automatique'],
    );
  });

  it('reads a JSON array, encoded or already parsed', () => {
    expect(parseServices({ services: '["Boutique","Lavage"]' })).toEqual(['Boutique', 'Lavage']);
    expect(parseServices({ services: ['Boutique', 'Lavage'] })).toEqual(['Boutique', 'Lavage']);
  });

  it('unwraps a single-service object', () => {
    expect(parseServices({ services: { service: ['Boutique'] } })).toEqual(['Boutique']);
    // `service` as a lone string is not a list — nothing to read
    expect(parseServices({ services: { service: 'Boutique' } })).toEqual([]);
  });

  it('falls back to `//` splitting when the JSON-looking string does not parse', () => {
    expect(parseServices({ services: '{Boutique//Lavage' })).toEqual(['{Boutique', 'Lavage']);
  });

  it('returns nothing for an empty or absent field', () => {
    expect(parseServices({})).toEqual([]);
    expect(parseServices({ services: '' })).toEqual([]);
    expect(parseServices({ services: '  ' })).toEqual([]);
    expect(parseServices({ services: '//' })).toEqual([]);
  });
});

describe('deriveTags', () => {
  // The gouv flux's service vocabulary is closed and free-text. These are the
  // strings the tag rules actually key on, plus the two « additifs » ones the
  // AdBlue filter must NOT be fooled by.
  const VOCABULARY = [
    'Boutique alimentaire',
    'Boutique non alimentaire',
    'Lavage automatique',
    'Lavage manuel',
    'Gonflage',
    'Station de gonflage',
    'Vente de gaz domestique',
    "Vente d'additifs carburants",
    'Carburant additivé',
    'Piste poids lourds',
    'Automate CB 24/24',
    'Restauration à emporter',
    'Toilettes publiques',
    'Aire de camping-cars',
    'GNV',
  ]

  it('never claims AdBlue: the source publishes no such signal', () => {
    // One at a time, and all of them at once — no combination may produce it
    for (const service of VOCABULARY) {
      expect(deriveTags([service], {})).not.toContain('adBlue')
    }
    expect(deriveTags(VOCABULARY, {})).not.toContain('adBlue')
  })

  it('still reads « Carburant additivé » as « additives »', () => {
    expect(deriveTags(['Carburant additivé'], {})).toContain('additives')
    // The `/additiv/i` rule keys on the ACCENTED adjective, so the bottled
    // « additifs » of the shop have never set the tag — documenting the rule
    // as it stands, not endorsing it
    expect(deriveTags(["Vente d'additifs carburants"], {})).toEqual([])
    // « Piste poids lourds » correlates with an AdBlue lane but asserts nothing
    expect(deriveTags(['Piste poids lourds'], {})).toEqual(['truckLane'])
  })

  it('reads the toilets, both kinds of food and the truck lane', () => {
    expect(deriveTags(['Toilettes publiques'], {})).toEqual(['toilets'])
    expect(deriveTags(['Restauration à emporter'], {})).toEqual(['food'])
    expect(deriveTags(['Restauration sur place', 'Restauration à emporter'], {})).toEqual(['food'])
    // A bar serves drinks, a campervan area is not a truck lane
    expect(deriveTags(['Bar', 'Aire de camping-cars', 'Boutique alimentaire'], {})).toEqual(['shop'])
  })
})

describe('parseClock', () => {
  it('reads the dotted, colon and h separators', () => {
    expect(parseClock('08.00')).toBe(480);
    expect(parseClock('8:30')).toBe(510);
    expect(parseClock('19h45')).toBe(1185);
    expect(parseClock('24.00')).toBe(1440);
  });

  it('rejects impossible and malformed clocks', () => {
    expect(parseClock('25.00')).toBe(null);
    expect(parseClock('08.60')).toBe(null);
    expect(parseClock('8:5')).toBe(null);
    expect(parseClock('0800')).toBe(null);
    expect(parseClock('')).toBe(null);
    expect(parseClock(undefined)).toBe(null);
    expect(parseClock(800)).toBe(null);
  });
});

describe('parseOpeningHours', () => {
  it('flags a 24/24 automat from the dedicated column', () => {
    expect(parseOpeningHours({ horaires_automate_24_24: 'Oui' })).toEqual({ auto24: true, days: {} });
    expect(parseOpeningHours({ horaires_automate_24_24: 'Non' })).toBe(undefined);
  });

  it('flags a 24/24 automat from the @automate-24-24 attribute', () => {
    expect(parseOpeningHours({ horaires: '{"@automate-24-24":"1"}' })).toEqual({
      auto24: true,
      days: {},
    });
    expect(parseOpeningHours({ horaires: '{"@automate-24-24":""}' })).toBe(undefined);
  });

  it('reads the day ranges of the horaires JSON string', () => {
    const hours = parseOpeningHours({
      horaires:
        '{"@automate-24-24":"","jour":[' +
        '{"@id":"1","@nom":"Lundi","@ferme":"","horaire":{"@ouverture":"08.00","@fermeture":"19.30"}},' +
        '{"@id":"7","@nom":"Dimanche","@ferme":"1"}]}',
    });
    expect(hours).toEqual({
      auto24: false,
      days: {
        1: { closed: false, ranges: [{ open: 480, close: 1170 }] },
        7: { closed: true, ranges: [] },
      },
    });
  });

  it('keeps every range of a split day', () => {
    const hours = parseOpeningHours({
      horaires: {
        jour: {
          '@id': 3,
          horaire: [
            { '@ouverture': '08.00', '@fermeture': '12.30' },
            { ouverture: '14.00', fermeture: '19.00' },
          ],
        },
      },
    });
    expect(hours?.days[3]).toEqual({
      closed: false,
      ranges: [
        { open: 480, close: 750 },
        { open: 840, close: 1140 },
      ],
    });
  });

  it('drops the "01.00 → 01.00" placeholder, leaving the day unknown', () => {
    expect(
      parseOpeningHours({
        horaires:
          '{"jour":[{"@id":"2","@ferme":"","horaire":{"@ouverture":"01.00","@fermeture":"01.00"}}]}',
      }),
    ).toBe(undefined);
  });

  it('keeps a day closed even when it carries a placeholder range', () => {
    expect(
      parseOpeningHours({
        horaires:
          '{"jour":[{"@id":"7","@ferme":"1","horaire":{"@ouverture":"01.00","@fermeture":"01.00"}}]}',
      }),
    ).toEqual({ auto24: false, days: { 7: { closed: true, ranges: [] } } });
  });

  it('ignores days outside 1…7 and unusable entries', () => {
    expect(
      parseOpeningHours({
        horaires:
          '{"jour":[{"@id":"0","@ferme":"1"},{"@id":"8","@ferme":"1"},{"@id":"x","@ferme":"1"},null]}',
      }),
    ).toBe(undefined);
  });

  it('returns unknown when the field is absent or unparseable', () => {
    expect(parseOpeningHours({})).toBe(undefined);
    expect(parseOpeningHours({ horaires: '' })).toBe(undefined);
    expect(parseOpeningHours({ horaires: '{not json' })).toBe(undefined);
    expect(parseOpeningHours({ horaires: '{"jour":[]}' })).toBe(undefined);
  });

  it('keeps the days of a station whose automat column also says 24/24', () => {
    expect(
      parseOpeningHours({
        horaires_automate_24_24: 'Oui',
        horaires: '{"jour":[{"@id":"1","horaire":{"@ouverture":"08.00","@fermeture":"20.00"}}]}',
      }),
    ).toEqual({
      auto24: true,
      days: { 1: { closed: false, ranges: [{ open: 480, close: 1200 }] } },
    });
  });
});

describe('frDatasetId', () => {
  it('reads the numeric dataset id off the prefixed form', () => {
    expect(frDatasetId('fr-80570001')).toBe(80570001);
  });

  it('rejects coordinate-fallback ids and other countries', () => {
    expect(frDatasetId('fr-43.60000,1.44000')).toBeNull();
    expect(frDatasetId('es-1234')).toBeNull();
    expect(frDatasetId('su')).toBeNull();
  });
});

describe('getStationsByIds', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends one numeric in-list and parses the records back', async () => {
    // The flux types `id` as an int — a quoted list is rejected upstream
    // (IncompatibleTypesInComparisonFilter), so the list must stay bare.
    const calls: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(String(url));
      return {
        ok: true,
        json: async () => ({
          total_count: 1,
          results: [
            {
              id: 80570001,
              ville: 'Dargnies',
              geom: { lat: 50.06, lon: 1.52 },
              gazole_prix: '1.80',
            },
          ],
        }),
      };
    });

    const stations = await new FrStationsProvider().getStationsByIds([
      'fr-80570001',
      'fr-43.60000,1.44000', // names no dataset row — dropped from the list
      'es-1234', // another country's scheme — ignored
    ]);

    expect(calls).toHaveLength(1);
    const url = new URL(calls[0], 'http://localhost');
    expect(url.searchParams.get('where')).toBe('id in (80570001)');
    expect(stations.map((s) => s.id)).toEqual(['fr-80570001']);
    expect(stations[0].prices.diesel?.value).toBe(1.8);
  });

  it.each([
    ["Saint-Cyr-l'École", "Saint-Cyr-l'École"],
    ['Argenton-sur-Creuse', 'Argenton-sur-Creuse'],
    ['BRIVE-LA-GAILLARDE', 'Brive-la-Gaillarde'],
  ])('writes the town %s as %s', async (ville, town) => {
    const record = { id: 1, ville, geom: { lat: 48.8, lon: 2.06 }, gazole_prix: '1.80' };
    vi.stubGlobal('fetch', async () => ({
      ok: true,
      json: async () => ({ total_count: 1, results: [record] }),
    }));
    const [station] = await new FrStationsProvider().getStationsByIds(['fr-1']);
    expect([station.city, station.name]).toEqual([town, `Station · ${town}`]);
  });

  it('makes no request at all when no id is expressible', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('must not be called');
    });
    expect(await new FrStationsProvider().getStationsByIds(['fr-1.0,2.0', 'ad-7'])).toEqual([]);
  });
});

describe('getStationsNear', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const PARIS = { lat: 48.8566, lng: 2.3522 };
  /** Row `n` of the nearest-first listing, `stepDeg` further north each time. */
  const row = (n: number, stepDeg = 0.001) => ({
    id: 75000000 + n,
    geom: { lat: PARIS.lat + n * stepDeg, lon: PARIS.lng },
    gazole_prix: '1.80',
  });
  const rows = (count: number, stepDeg?: number) =>
    Array.from({ length: count }, (_, i) => row(i + 1, stepDeg));

  /**
   * Stands in for the flux: serves `all` by limit/offset and records the
   * price queries. The brand index request fails, which the provider absorbs.
   */
  function stubFlux(
    all: unknown[],
    opts: { total?: number | null; rejectOrder?: boolean } = {},
  ): URL[] {
    const calls: URL[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(String(input), 'http://localhost');
      if (!url.pathname.endsWith('/records')) return { ok: false, status: 404 };
      calls.push(url);
      if (opts.rejectOrder && url.searchParams.has('order_by')) return { ok: false, status: 400 };
      const offset = Number(url.searchParams.get('offset'));
      const limit = Number(url.searchParams.get('limit'));
      const total = opts.total === undefined ? all.length : opts.total;
      return {
        ok: true,
        json: async () => ({
          ...(total == null ? {} : { total_count: total }),
          results: all.slice(offset, offset + limit),
        }),
      };
    });
    return calls;
  }

  it('asks for the stations nearest first, with a stable tiebreak', async () => {
    const calls = stubFlux(rows(2));
    const onCapped = vi.fn();

    const stations = await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped });

    expect(calls).toHaveLength(1);
    expect(calls[0].searchParams.get('where')).toBe(
      "within_distance(geom, geom'POINT(2.35 48.86)', 26km)",
    );
    expect(calls[0].searchParams.get('order_by')).toBe(
      "distance(geom, geom'POINT(2.35 48.86)'), id",
    );
    expect(stations.map((s) => s.id)).toEqual(['fr-75000001', 'fr-75000002']);
    // A complete disc reports nothing: the caller records what it asked for
    expect(onCapped).not.toHaveBeenCalled();
  });

  it('asks around a coarser point, and keeps the stations of the real zone', async () => {
    const at = { lat: 44.837789, lng: -0.579183 };
    // Almost every kilometre to the north and to the south, past both edges
    const all = Array.from({ length: 13 }, (_, i) => ({
      id: 33000000 + i,
      geom: { lat: at.lat + (i - 6) * 0.0089, lon: at.lng },
      gazole_prix: '1.80',
    }));
    const calls = stubFlux(all);

    const stations = await new FrStationsProvider().getStationsNear(at, 5);

    for (const param of ['where', 'order_by'])
      expect(calls[0].searchParams.get(param)).toContain("POINT(-0.58 44.84)'");
    expect(calls[0].searchParams.get('where')).toContain('6km');
    // Exactly the five on each side
    expect(stations.map((st) => haversineKm(at, st) <= 5)).toEqual(Array(11).fill(true));
  });

  it('keeps one station per id when a row comes back on two pages', async () => {
    // Row 100 repeats at the top of the second page, as a shifting listing does
    stubFlux([...rows(100), row(100), row(101)]);

    const stations = await new FrStationsProvider().getStationsNear(PARIS, 25);

    expect(stations).toHaveLength(101);
    expect(new Set(stations.map((s) => s.id)).size).toBe(101);
  });

  it('without the export, reports the radius the pages cover', async () => {
    // Central Paris: 509 stations within 25 km, 300 let through — here packed
    // 11 m apart, so the 300th sits ~3.3 km out, less twice
    // the 0.4 km between Paris and the point asked for
    const calls = stubFlux(rows(509, 0.0001));
    const onCapped = vi.fn();

    const stations = await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped });

    expect(calls.map((u) => u.searchParams.get('offset'))).toEqual(['0', '100', '200']);
    expect(stations).toHaveLength(300);
    expect(stations[299].id).toBe('fr-75000300');
    expect(onCapped).toHaveBeenCalledTimes(1);
    const [coveredKm] = onCapped.mock.calls[0] as [number];
    expect(coveredKm).toBeGreaterThan(2.5);
    expect(coveredKm).toBeLessThan(3.34);
  });

  /** The export of the disc, beside the pages of `stubFlux` */
  function stubExport(answer: Record<string, unknown>[] | number) {
    const pages = globalThis.fetch as unknown as (url: string) => Promise<unknown>;
    const asked: URL[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(String(input), 'http://localhost');
      if (!url.pathname.endsWith('/exports/json')) return pages(input);
      asked.push(url);
      return typeof answer === 'number'
        ? { ok: false, status: answer }
        : { ok: true, status: 200, json: async () => answer };
    });
    return asked;
  }

  it('takes a dense disc whole, in one more request', async () => {
    const all = rows(509, 0.0001);
    const calls = stubFlux(all);
    const asked = stubExport([...all].reverse());
    const onCapped = vi.fn();
    const onPartial = vi.fn();

    const stations = await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped, onPartial });

    expect(stations).toHaveLength(509);
    expect(onCapped).not.toHaveBeenCalled();
    // The nearest hundred still show first
    expect(onPartial.mock.calls[0][0]).toHaveLength(100);
    expect(calls).toHaveLength(1);
    expect(asked.map((u) => u.searchParams.get('where'))).toEqual([
      "within_distance(geom, geom'POINT(2.35000 48.86000)', 26km)",
    ]);
  });

  it('asks page by page when the export fails or comes back short', async () => {
    for (const answer of [503, rows(150)]) {
      const calls = stubFlux(rows(509, 0.0001));
      const asked = stubExport(answer);
      const onCapped = vi.fn();

      const stations = await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped });

      expect(asked).toHaveLength(1);
      expect(calls).toHaveLength(3);
      expect(stations).toHaveLength(300);
      expect(onCapped).toHaveBeenCalledTimes(1);
    }
  });

  it('never claims more than the radius it was asked for', async () => {
    // Coordinates the flux places beyond the disc it matched them in
    stubFlux(rows(509, 0.001));
    const onCapped = vi.fn();

    await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped });

    expect(onCapped).toHaveBeenCalledWith(25);
  });

  it('does not report a cap when exactly the cap is all there is', async () => {
    stubFlux(rows(300));
    const onCapped = vi.fn();

    await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped });

    expect(onCapped).not.toHaveBeenCalled();
  });

  it('assumes a cap when a full last page comes without a total', async () => {
    stubFlux(rows(300), { total: null });
    const onCapped = vi.fn();

    await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped });

    expect(onCapped).toHaveBeenCalledTimes(1);
  });

  it('falls back to the plain query when the flux refuses the ordering, and then claims nothing', async () => {
    const calls = stubFlux(rows(509, 0.0001), { rejectOrder: true });
    const onCapped = vi.fn();

    const stations = await new FrStationsProvider().getStationsNear(PARIS, 25, { onCapped });

    expect(calls.map((u) => [u.searchParams.has('order_by'), u.searchParams.get('offset')])).toEqual([
      [true, '0'],
      [false, '0'],
      [false, '100'],
      [false, '200'],
    ]);
    expect(stations).toHaveLength(300);
    // Upstream order says nothing about distance: no part of the disc is complete
    expect(onCapped).toHaveBeenCalledWith(0);
  });

  /** Holds the answers matching `held` until `release()` */
  function hold(held: (url: URL) => boolean) {
    const answer = globalThis.fetch as unknown as (url: string) => Promise<unknown>;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(String(input), 'http://localhost');
      asked.push(url.searchParams.get('offset') ?? url.pathname);
      if (held(url)) await gate;
      return answer(input);
    });
    return { asked, release };
  }

  it('publishes the nearest hundred while the next pages, asked together, are awaited', async () => {
    stubFlux(rows(509, 0.0001));
    const { asked, release } = hold((url) => ['100', '200'].includes(url.searchParams.get('offset') ?? ''));
    const onPartial = vi.fn();

    const done = new FrStationsProvider().getStationsNear(PARIS, 25, { onPartial });
    await vi.waitFor(() => expect(asked).toEqual(expect.arrayContaining(['100', '200'])));

    expect(onPartial).toHaveBeenCalledTimes(1);
    const [stations, coveredKm] = onPartial.mock.calls[0] as [{ id: string }[], number];
    expect(stations).toHaveLength(100);
    // Never farther than the hundredth station, 1.1 km away
    expect(coveredKm).toBeGreaterThan(0.3);
    expect(coveredKm).toBeLessThan(1.12);

    release();
    expect(await done).toHaveLength(300);
  });

  it('asks for no page past the total', async () => {
    const calls = stubFlux(rows(150));
    expect(await new FrStationsProvider().getStationsNear(PARIS, 25)).toHaveLength(150);
    expect(calls.map((u) => u.searchParams.get('offset'))).toEqual(['0', '100']);
  });

  it('publishes a complete zone without waiting for the brand index', async () => {
    stubFlux(rows(2));
    const { release } = hold((url) => url.pathname === '/brands-fr.json');
    const onPartial = vi.fn();

    const done = new FrStationsProvider().getStationsNear(PARIS, 25, { onPartial });
    await vi.waitFor(() => expect(onPartial).toHaveBeenCalledTimes(1));

    expect(onPartial.mock.calls[0][0]).toHaveLength(2);
    expect(onPartial.mock.calls[0][1]).toBe(25);
    release();
    await done;
  });

  it('publishes nothing in upstream order: no part of the disc is known to be complete', async () => {
    stubFlux(rows(150), { rejectOrder: true });
    const { asked, release } = hold((url) => url.searchParams.get('offset') === '100');
    const onPartial = vi.fn();

    const done = new FrStationsProvider().getStationsNear(PARIS, 25, { onPartial });
    await vi.waitFor(() => expect(asked).toContain('100'));
    expect(onPartial).not.toHaveBeenCalled();
    release();
    await done;
  });

  it('still fails on any other transport error', async () => {
    vi.stubGlobal('fetch', async () => ({ ok: false, status: 503 }));
    await expect(new FrStationsProvider().getStationsNear(PARIS, 25)).rejects.toThrow('HTTP 503');
  });
});

describe('getStationsAlong', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  interface Disc {
    center: GeoPoint;
    radiusKm: number;
  }

  type Outcome = 'ok' | 'network' | number;

  /**
   * A stand-in for the flux's export endpoint: answers the OR-ed
   * `within_distance` discs of one request out of `dataset`, whole, and
   * records every disc and every request. `outcomes` scripts the first calls
   * (a dropped connection, an HTTP status); past its end everything answers.
   */
  function stubFlux(
    dataset: { id: number; lat: number; lng: number }[],
    outcomes: Outcome[] = [],
  ) {
    const discs: Disc[] = [];
    const requests: URL[] = [];
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(String(input), 'http://localhost');
      // The OSM brand index is not what these tests are about
      if (!url.pathname.endsWith('/exports/json')) throw new Error('offline');
      requests.push(url);
      const outcome = outcomes[requests.length - 1] ?? 'ok';
      if (outcome === 'network') throw new TypeError('Failed to fetch');
      if (outcome !== 'ok') return { ok: false, status: outcome, json: async () => ({}) };
      const asked: Disc[] = [];
      const where = url.searchParams.get('where') ?? '';
      for (const m of where.matchAll(/POINT\(([-\d.]+) ([-\d.]+)\)', ([\d.]+)km/g)) {
        asked.push({ center: { lat: Number(m[2]), lng: Number(m[1]) }, radiusKm: Number(m[3]) });
      }
      if (!asked.length) throw new Error(`unexpected where: ${url.search}`);
      discs.push(...asked);
      return {
        ok: true,
        status: 200,
        json: async () =>
          dataset
            .filter((s) => asked.some((d) => haversineKm(s, d.center) <= d.radiusKm))
            .map((s) => ({
              id: s.id,
              ville: 'Ville',
              geom: { lat: s.lat, lon: s.lng },
              gazole_prix: '1.80',
            })),
      };
    });
    return { discs, requests };
  }

  /** A dense polyline heading east then north-east, ~1 km between vertices */
  function syntheticRoute(km: number): GeoPoint[] {
    const line: GeoPoint[] = [];
    let lat = 43.6;
    let lng = 1.44;
    for (let i = 0; i <= km; i++) {
      line.push({ lat, lng });
      // A bend every 90 km, so the route is not one straight line
      if (Math.floor(i / 90) % 2 === 0) lng += 1 / 80.6;
      else {
        lat += 0.7 / 111.2;
        lng += 0.7 / 80.6;
      }
    }
    return line;
  }

  /** One station right on every fifth vertex, the destination among them */
  function stationsOn(route: GeoPoint[]) {
    return route
      .filter((_, i) => i % 5 === 0 || i === route.length - 1)
      .map((p, i) => ({ id: 1000 + i, lat: p.lat, lng: p.lng }));
  }

  it('reads along a route everything it reads of a station fetched by id', async () => {
    const jour = { '@id': '1', '@ferme': '', horaire: { '@ouverture': '08.00', '@fermeture': '19.30' } };
    const fuels = ['gazole', 'e10', 'sp98', 'sp95', 'e85', 'gplc'];
    const record: Record<string, unknown> = {
      id: 31000001,
      latitude: '4360000',
      longitude: '144000',
      geom: { lat: 43.6, lon: 1.44 },
      cp: '31000',
      pop: 'A',
      adresse: '1 rue du Test',
      ville: 'Toulouse',
      horaires: JSON.stringify({ '@automate-24-24': '1', jour: [jour] }),
      horaires_automate_24_24: 'Oui',
      services: '{"service":["Boutique alimentaire"]}',
      prix: null,
      ...Object.fromEntries(
        fuels.flatMap((f, i) => [
          // Half of them priced, the other half out of stock
          [`${f}_prix`, i % 2 ? null : '1.80'],
          [`${f}_maj`, i % 2 ? null : '2026-12-20T08:00:00+00:00'],
          [`${f}_rupture_type`, i % 2 ? 'temporaire' : null],
          [`${f}_rupture_debut`, i % 2 ? '2026-12-21T08:00:00+00:00' : null],
        ]),
      ),
    };
    vi.stubGlobal('fetch', async (input: string) => {
      const url = new URL(String(input), 'http://localhost');
      if (url.pathname.endsWith('/records'))
        return { ok: true, status: 200, json: async () => ({ total_count: 1, results: [record] }) };
      if (!url.pathname.endsWith('/exports/json')) throw new Error('offline');
      // The export answers the columns it was asked for, and no other
      const row = Object.fromEntries(
        (url.searchParams.get('select') ?? '').split(',').map((col) => [col, record[col]]),
      );
      return { ok: true, status: 200, json: async () => [row] };
    });

    const provider = new FrStationsProvider();
    const [byId] = await provider.getStationsByIds(['fr-31000001']);
    const [along] = await provider.getStationsAlong(syntheticRoute(5), 5);

    expect(Object.keys(byId.outages ?? {}).sort()).toEqual(['e10', 'lpg', 'unleaded95']);
    expect(along).toMatchObject(byId);
  });

  it('answers a city-dense stretch in one request, however many stations it holds', async () => {
    // 250 stations packed around the middle of a short route — three pages of
    // the paged endpoint, one export
    const route = syntheticRoute(30);
    const mid = route[15];
    const dataset = Array.from({ length: 250 }, (_, i) => ({
      id: 31000001 + i,
      lat: mid.lat + ((i % 10) - 5) * 0.002,
      lng: mid.lng + (Math.floor(i / 10) - 12) * 0.002,
    }));
    const flux = stubFlux(dataset);

    const stations = await new FrStationsProvider().getStationsAlong(route, 5);

    expect(new Set(stations.map((s) => s.id)).size).toBe(250);
    expect(stations).toHaveLength(250);
    expect(flux.requests).toHaveLength(1);
  });

  it.each([
    [120, 1],
    [400, 2],
    [556, 3],
    [1000, 5],
  ])(
    'covers every vertex of a %i km route in %i requests, destination included',
    async (km, expectedRequests) => {
      const route = syntheticRoute(km);
      const corridorKm = 5;
      const dataset = stationsOn(route);
      const flux = stubFlux(dataset);

      const stations = await new FrStationsProvider().getStationsAlong(route, corridorKm);

      for (const v of route) {
        // The disc must reach the whole corridor around the vertex, not just the vertex
        const covered = flux.discs.some((d) => haversineKm(v, d.center) + corridorKm <= d.radiusKm);
        expect(covered).toBe(true);
      }
      const dest = route[route.length - 1];
      expect(flux.discs.some((d) => haversineKm(dest, d.center) < 1)).toBe(true);
      // The discs hug the road: none reaches tens of km off it
      for (const d of flux.discs) expect(d.radiusKm).toBeLessThanOrEqual(20);

      const expected = dataset.filter((s) => nearestOnPolyline(s, route).distKm <= corridorKm);
      expect(stations.map((s) => s.id).sort()).toEqual(expected.map((s) => `fr-${s.id}`).sort());
      expect(flux.requests).toHaveLength(expectedRequests);
    },
  );

  it('asks only for the columns it parses', async () => {
    const route = syntheticRoute(30);
    const flux = stubFlux(stationsOn(route));

    await new FrStationsProvider().getStationsAlong(route, 5);

    const select = flux.requests[0].searchParams.get('select')?.split(',') ?? [];
    expect(select).toEqual(expect.arrayContaining(['id', 'latitude', 'longitude', 'gazole_prix', 'gazole_maj', 'horaires']));
    // Both repeat what other columns say
    expect(select).not.toContain('geom');
    expect(select).not.toContain('prix');
    // The export answers whole: no paging parameters at all
    expect(flux.requests[0].searchParams.has('limit')).toBe(false);
    expect(flux.requests[0].searchParams.has('offset')).toBe(false);
  });

  it.each<[string, Outcome]>([
    ['a dropped connection', 'network'],
    ['a 503', 503],
    ['a 429', 429],
  ])('retries %s once instead of failing the whole corridor', async (_label, outcome) => {
    vi.useFakeTimers();
    const route = syntheticRoute(30);
    const dataset = stationsOn(route);
    const flux = stubFlux(dataset, [outcome]);

    const pending = new FrStationsProvider().getStationsAlong(route, 5);
    await vi.runAllTimersAsync();
    const stations = await pending;

    expect(stations).toHaveLength(dataset.length);
    expect(flux.requests).toHaveLength(2);
  });

  it('gives up after the retry: a stretch without its stations is not a corridor', async () => {
    vi.useFakeTimers();
    const route = syntheticRoute(30);
    const flux = stubFlux(stationsOn(route), ['network', 'network']);

    const pending = new FrStationsProvider().getStationsAlong(route, 5);
    const outcome = expect(pending).rejects.toThrow('Failed to fetch');
    await vi.runAllTimersAsync();
    await outcome;

    expect(flux.requests).toHaveLength(2);
  });

  it('does not retry a refusal that a second ask cannot change', async () => {
    const route = syntheticRoute(30);
    const flux = stubFlux(stationsOn(route), [404]);

    await expect(new FrStationsProvider().getStationsAlong(route, 5)).rejects.toThrow('404');

    expect(flux.requests).toHaveLength(1);
  });

  it('falls back to whole records when the flux refuses the column list', async () => {
    const route = syntheticRoute(30);
    const dataset = stationsOn(route);
    const flux = stubFlux(dataset, [400]);

    const stations = await new FrStationsProvider().getStationsAlong(route, 5);

    expect(stations).toHaveLength(dataset.length);
    expect(flux.requests.map((u) => u.searchParams.has('select'))).toEqual([true, false]);
  });

  it('reads a `{ results }` envelope like a bare array', async () => {
    const route = syntheticRoute(30);
    vi.stubGlobal('fetch', async (input: string) => {
      if (!String(input).includes('/exports/json')) throw new Error('offline');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          total_count: 1,
          results: [{ id: 7, geom: { lat: route[10].lat, lon: route[10].lng }, gazole_prix: '1.80' }],
        }),
      };
    });

    const stations = await new FrStationsProvider().getStationsAlong(route, 5);

    expect(stations.map((s) => s.id)).toEqual(['fr-7']);
  });

  it('keeps a station by where its forecourt is, not by where the flux put it', async () => {
    const route = syntheticRoute(30);
    const north = (km: number) => ({ lat: route[10].lat + km / 111.2, lng: route[10].lng });
    // [flux, forecourt]: one moves out of the corridor, the other into it
    const [leaves, enters] = [
      [north(4.95), north(5.05)],
      [north(5.05), north(4.95)],
    ];
    const rows = [leaves[0], { ...enters[0], lng: enters[0].lng + 0.1 }];
    const pois = [leaves[1], { ...enters[1], lng: enters[1].lng + 0.1 }];
    vi.resetModules();
    vi.stubGlobal('fetch', async (input: string) => ({
      ok: true,
      status: 200,
      json: async () =>
        String(input).includes('/exports/json')
          ? rows.map((p, i) => ({
              id: i + 1,
              ville: 'Ville',
              geom: { lat: p.lat, lon: p.lng },
              gazole_prix: '1.80',
            }))
          : { labels: ['Avia'], pois: pois.map((p) => [p.lat, p.lng, 0]) },
    }));
    // A fresh module: the brand index is loaded once per session
    const { FrStationsProvider: Fresh } = await import('./FrStationsProvider');

    const stations = await new Fresh().getStationsAlong(route, 5);

    expect(stations.map((s) => s.id)).toEqual(['fr-2']);
    expect(stations[0].lat).toBe(pois[1].lat);
  });
});
