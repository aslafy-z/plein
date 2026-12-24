import { describe, it, expect } from 'vitest';
import { mergeByKind, placeAbroad, queryCoverage, rankByKind, samePlace, withoutCentre, withoutShorthand } from './geocodeRank';
import type { GeocodeResult, PlaceKind } from './types';

const at = (label: string, kind: PlaceKind): GeocodeResult => ({
  label,
  sublabel: '',
  point: { lat: 43.6, lng: 1.44 },
  kind,
});

describe('withoutCentre', () => {
  it.each([
    ['toulouse centre', 'toulouse'],
    ['Lyon Centre ', 'Lyon'],
    ['perpignan centre ville', 'perpignan'],
    ['Perpinyà centre-ville', 'Perpinyà'],
    ['lille-centre', 'lille'],
    ['madrid centro', 'madrid'],
    ['castelo branco, centro', 'castelo branco'],
    ['le puy centre', 'le puy'],
  ])('asks for the town of « %s »', (typed, town) => {
    expect(withoutCentre(typed)).toBe(town)
  })

  it.each([
    'centre',
    'centro',
    'centre commercial labège',
    'centre ville',
    'rue du centre',
    'hôtel du centre',
    'calle del centro',
    'café do centro',
    'le centre',
    'toulouse cent',
    'épicentre',
  ])('leaves « %s » as it is', (typed) => {
    expect(withoutCentre(typed)).toBe(typed)
  })
})

describe('withoutShorthand', () => {
  it.each([
    ['aéroport cdg', 'aéroport Charles de Gaulle'],
    ['CDG', 'Charles de Gaulle'],
    ['cdg2', 'cdg2'],
    ['roissy', 'roissy'],
  ])('« %s »', (typed, asked) => {
    expect(withoutShorthand(typed)).toBe(asked)
  })

  it('counts as the name of the airport', () => {
    expect(queryCoverage('aéroport cdg', at('Aéroport Charles de Gaulle', 'poi'))).toBe(1)
    expect(queryCoverage('aéroport charles de gaulle', at('Aéroport CDG', 'poi'))).toBe(1)
  })
})

describe('rankByKind', () => {
  it('offers the town before the street of the same name', () => {
    const out = rankByKind([
      at('Rue de Bayonne', 'street'),
      at('12 rue de Bayonne', 'address'),
      at('Bayonne', 'locality'),
    ]);
    expect(out.map((r) => r.label)).toEqual(['Bayonne', 'Rue de Bayonne', '12 rue de Bayonne']);
  });

  it('puts a point of interest after the towns and before the streets', () => {
    const out = rankByKind([
      at('Rue de la Gare', 'street'),
      at('Gare de Bayonne', 'poi'),
      at('Bayonne', 'locality'),
    ]);
    expect(out.map((r) => r.kind)).toEqual(['locality', 'poi', 'street']);
  });

  it('puts a hamlet after every town and before the points of interest', () => {
    const out = rankByKind([
      at('Gare de Saint-Malo', 'poi'),
      at('Saint-Malo 56800 Loyat', 'hamlet'),
      at('Saint-Malo', 'locality'),
    ]);
    expect(out.map((r) => r.kind)).toEqual(['locality', 'hamlet', 'poi']);
  });

  it('keeps the source relevance order inside one kind', () => {
    const out = rankByKind([at('Toulouse', 'locality'), at('Toulon', 'locality')]);
    expect(out.map((r) => r.label)).toEqual(['Toulouse', 'Toulon']);
  });

  it('drops a repeated label, keeping its best-ranked occurrence', () => {
    const out = rankByKind([at('Andorre-la-Vieille', 'street'), at('Andorre-la-Vieille', 'locality')]);
    expect(out).toHaveLength(1);
    expect(out[0].kind).toBe('locality');
  });

  it('ranks an unclassified result last', () => {
    const out = rankByKind([at('Truc', 'other'), at('12 rue Machin', 'address')]);
    expect(out.map((r) => r.label)).toEqual(['12 rue Machin', 'Truc']);
  });
});

describe('homonymous places', () => {
  const town = (label: string, sublabel: string, lat: number, lng: number): GeocodeResult => ({
    label,
    sublabel,
    point: { lat, lng },
    kind: 'locality',
  });

  it('keeps every town of one name when the line under it tells them apart', () => {
    const out = rankByKind([
      town('Valence', '26, Drôme, Auvergne-Rhône-Alpes', 44.93, 4.89),
      town('Valence', '82, Tarn-et-Garonne, Occitanie', 44.11, 0.89),
      town('Valence', '16, Charente, Nouvelle-Aquitaine', 45.78, 0.29),
    ]);
    expect(out.map((r) => r.sublabel)).toEqual([
      '26, Drôme, Auvergne-Rhône-Alpes',
      '82, Tarn-et-Garonne, Occitanie',
      '16, Charente, Nouvelle-Aquitaine',
    ]);
  });

  it('collapses the same label and sublabel coming from two sources', () => {
    const fr = [town('Le Perthus', 'Pyrénées-Orientales', 42.464, 2.863)];
    const es = [town('Le Perthus', 'Pyrénées-Orientales', 42.47, 2.87)];
    expect(mergeByKind([fr, es])).toEqual(fr);
  });

  it('collapses one spot two sources describe in their own words', () => {
    const fr = [town('Le Perthus', '66, Pyrénées-Orientales, Occitanie', 42.464, 2.863)];
    const es = [town('Le Perthus', 'Girona', 42.4645, 2.8635)];
    expect(mergeByKind([fr, es])).toEqual(fr);
  });

  it('reads a name whatever its accents, hyphens and abbreviations', () => {
    const ban = town('Saint-Étienne', '42, Loire, Auvergne-Rhône-Alpes', 45.4339, 4.3897)
    expect(samePlace(ban, town('ST ETIENNE', '', 45.434, 4.39))).toBe(true)
    expect(samePlace(ban, town('Sainte-Étienne', '', 45.434, 4.39))).toBe(false)
  });

  it('keeps a label two countries share', () => {
    const fr = [town('Valence', '26, Drôme, Auvergne-Rhône-Alpes', 44.93, 4.89)];
    const pt: GeocodeResult[] = [{ ...town('Valence', '', 42.03, -8.64), country: 'pt' }];
    const ad: GeocodeResult[] = [{ ...town('Valence', '', 42.5, 1.52), country: 'ad' }];
    expect(mergeByKind([fr, ad, pt])).toHaveLength(3);
  });
});

describe('mergeByKind', () => {
  it('interleaves the sources inside a kind, and keeps the kinds apart', () => {
    const fr = [at('Le Perthus', 'locality'), at('Rue de France', 'street')];
    const es = [at('La Jonquera', 'locality'), at('Calle Mayor', 'street')];
    expect(mergeByKind([fr, es]).map((r) => r.label)).toEqual([
      'Le Perthus',
      'La Jonquera',
      'Rue de France',
      'Calle Mayor',
    ]);
  });

  it('lets one source fill a kind the others have nothing in', () => {
    const fr = [at('Toulouse', 'locality'), at('Toulon', 'locality')];
    const es = [at('Tolosa', 'locality')];
    expect(mergeByKind([fr, es, []]).map((r) => r.label)).toEqual([
      'Toulouse',
      'Tolosa',
      'Toulon',
    ]);
  });

  it('survives every source coming back empty', () => {
    expect(mergeByKind([[], [], []])).toEqual([]);
    expect(mergeByKind([])).toEqual([]);
  });
});

describe('queryCoverage', () => {
  const said = (label: string, sublabel = ''): GeocodeResult => ({ ...at(label, 'other'), sublabel });

  it('counts the words of the query a result says, accents and case aside', () => {
    expect(queryCoverage('aeroport toulouse', said('Aéroport de Toulouse-Blagnac'))).toBe(1);
    expect(queryCoverage('gare matabiau', said('Rue de la Gare'))).toBe(0.5);
    expect(queryCoverage('toulouze', said('Toulouse'))).toBe(0);
  });

  it('reads the line under the label too', () => {
    expect(queryCoverage('bayonne 64', said('Bayonne', '64, Pyrénées-Atlantiques'))).toBe(1);
  });

  it('takes only the word being typed as a prefix', () => {
    expect(queryCoverage('aeroport toul', said('Aéroport de Toulouse-Blagnac'))).toBe(1);
    // « paste » is finished: it is not the start of « Pasteur »
    expect(queryCoverage('rue paste albi', said('Rua Doutor Pasteur'))).toBe(0);
  });

  it('reads « st » and « ste » as « saint » and « sainte », on both sides', () => {
    expect(queryCoverage('st malo', said('Saint-Malo'))).toBe(1);
    expect(queryCoverage('saint malo', said('Route de St-Malo'))).toBe(1);
    expect(queryCoverage('ste maxime', said('Sainte-Maxime'))).toBe(1);
    expect(queryCoverage('st maxime', said('Sainte-Maxime'))).toBe(0.5);
    expect(queryCoverage('ste malo', said('Saint-Malo'))).toBe(0.5);
  });

  it('lets « st » still be the start of another word while it is typed', () => {
    expect(queryCoverage('rue st', said('Rue Strasbourg'))).toBe(1);
    expect(queryCoverage('rue st', said('Rue Saint-Malo'))).toBe(1);
    expect(queryCoverage('rue ste', said('Rue Stephenson'))).toBe(1);
  });

  it('counts the postcode the row does not show', () => {
    expect(queryCoverage('31000', { ...said('Toulouse'), postcode: '31000' })).toBe(1);
    expect(queryCoverage('310', { ...said('Toulouse'), postcode: '31000' })).toBe(1);
  });

  it('is zero for an empty query', () => {
    expect(queryCoverage('  ', said('Toulouse'))).toBe(0);
  });
});

describe('ranking against the query', () => {
  it('puts the address saying the whole query above nearer kinds that do not', () => {
    const fr = [at('Rue Pasteur 81000 Albi', 'street'), at('3 Rue Pasteur 81000 Albi', 'address')];
    const pt = [
      at('Pastelaria Albi', 'poi'),
      at('Rua Pasteur', 'street'),
      at('3 Rua Doutor Pasteur', 'address'),
    ];
    expect(mergeByKind([fr, pt], '3 rue pasteur albi').map((r) => r.label)).toEqual([
      '3 Rue Pasteur 81000 Albi',
      'Rue Pasteur 81000 Albi',
      '3 Rua Doutor Pasteur',
      'Pastelaria Albi',
      'Rua Pasteur',
    ]);
  });

  it('keeps the kind order between results that answer the query equally', () => {
    const out = rankByKind(
      [at('Rue de Bayonne', 'street'), at('Gare de Bayonne', 'poi'), at('Bayonne', 'locality')],
      'bayonne',
    );
    expect(out.map((r) => r.label)).toEqual(['Bayonne', 'Gare de Bayonne', 'Rue de Bayonne']);
  });

  it('leaves the list as it was when no word matches', () => {
    const out = rankByKind([at('Toulouse', 'locality'), at('Toulon', 'locality')], 'tuluz');
    expect(out.map((r) => r.label)).toEqual(['Toulouse', 'Toulon']);
  });
});

describe('a street that bears the name of a town', () => {
  // The answers of the BAN, in its order
  const METZ = at('12 Rue de Toulouse 57070 Metz', 'address')
  const TOULOUSE = at('Rue de Metz 31000 Toulouse', 'street')
  const order = (results: GeocodeResult[], query: string) => rankByKind(results, query).map((r) => r.label)

  it.each([
    '12 rue de metz toulouse',
    '12 bis rue de metz toulouse',
    '12b rue de metz, toul',
  ])('follows the order of the words: « %s »', (query) => {
    expect(order([METZ, TOULOUSE], query)[0]).toBe(TOULOUSE.label)
  })

  it('keeps the house number asked for when its street is the one typed', () => {
    const tours = [
      at('4 Rue de Tours 33000 Bordeaux', 'address'),
      at('Rue de Bordeaux 37000 Tours', 'street'),
      at('4 Rue de Bordeaux 37000 Tours', 'address'),
    ]
    expect(order(tours, '4 rue de bordeaux tours')).toEqual([
      '4 Rue de Bordeaux 37000 Tours',
      'Rue de Bordeaux 37000 Tours',
      '4 Rue de Tours 33000 Bordeaux',
    ])
    const versailles = [
      at('15 Avenue de Paris 78000 Versailles', 'address'),
      at('15 Avenue de Versailles 75016 Paris', 'address'),
    ]
    expect(order(versailles, '15 avenue de paris versailles')).toEqual(versailles.map((r) => r.label))
  })

  it('leaves the list when no street is in the order typed', () => {
    const list = [at('Rue de Toulouse 57070 Metz', 'street'), TOULOUSE]
    expect(order(list, 'toulouse rue de metz')).toEqual(list.map((r) => r.label))
  })

  it('leaves the towns and the places where they are', () => {
    const list = [at('Metz Toulouse', 'locality'), at('Toulouse Metz', 'poi'), at('Rue de Toulouse Metz', 'street'), at('Rue de Metz Toulouse', 'street')]
    expect(order(list, 'metz toulouse')).toEqual([
      'Metz Toulouse',
      'Toulouse Metz',
      'Rue de Metz Toulouse',
      'Rue de Toulouse Metz',
    ])
  })
})

describe('the home country first', () => {
  const fr = [at('Valence', 'locality'), at('Rue de Valence', 'street')];
  const pt = [at('Valença', 'locality'), at('Valença do Douro', 'locality'), at('Rua de Valença', 'street')];

  it('interleaves the countries when none is home', () => {
    expect(mergeByKind([fr, pt], 'valen').map((r) => r.label)).toEqual([
      'Valence',
      'Valença',
      'Valença do Douro',
      'Rue de Valence',
      'Rua de Valença',
    ]);
  });

  it('puts every home result of a kind before the others, kind by kind', () => {
    expect(mergeByKind([pt, fr], 'valen', 1).map((r) => r.label)).toEqual([
      'Valença',
      'Valença do Douro',
      'Valence',
      'Rua de Valença',
      'Rue de Valence',
    ]);
  });

  it('never lifts a home result above one that answers more of the query', () => {
    const out = mergeByKind([[at('Rua de Valença', 'street')], [at('Valence centre', 'locality')]], 'valence centre', 1);
    expect(out.map((r) => r.label)).toEqual(['Valence centre', 'Rua de Valença']);
  });
});


describe('placeAbroad', () => {
  const town = (label: string, abroad: string): GeocodeResult => ({ ...at(label, 'locality'), abroad });
  const order = (results: GeocodeResult[], abroad: GeocodeResult[], query: string) =>
    placeAbroad(results, abroad, query).map((r) => r.abroad ?? r.label);

  it('comes after the covered town of the same name, before the streets', () => {
    const covered = [at('Cologne', 'locality'), at('Rue de Cologne', 'street')];
    const abroad = [town('Cologne', 'DE'), town('Cologne', 'IT')];
    expect(order(covered, abroad, 'cologne')).toEqual(['Cologne', 'DE', 'IT', 'Rue de Cologne']);
  });

  it('comes before the towns that only begin with the text, or only say it', () => {
    const covered = [at('Romeny-sur-Marne', 'locality'), at('Saint-Rome', 'locality')];
    expect(order(covered, [town('Rome', 'IT')], 'rome')).toEqual(['IT', 'Romeny-sur-Marne', 'Saint-Rome']);
  });

  it('comes last of what says the text when known by another name', () => {
    const covered = [at('Rue de München', 'street'), at('Munster', 'locality')];
    expect(order(covered, [town('Munich', 'DE')], 'münchen')).toEqual(['Rue de München', 'DE', 'Munster']);
  });
});
