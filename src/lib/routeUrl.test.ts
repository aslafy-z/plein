import { describe, expect, it } from 'vitest';
import {
  coordinateLabel,
  parseRouteUrl,
  tripEnds,
  routeScreenFromUrl,
  routeUrlQuery,
  type RouteUrlView,
} from './routeUrl';

const VIEW: RouteUrlView = {
  fromPoint: { lat: 43.604652, lng: 1.444209 },
  fromLabel: 'Toulouse',
  fromIsCurrentPosition: false,
  toPoint: { lat: 44.8378, lng: -0.5792 },
  toLabel: 'Bordeaux centre',
  fuel: 'diesel',
  mode: 'balanced',
  vehicle: 'car',
  tank: 50,
  consumption: 6.5,
  startTankPct: 70,
  arrivalTankPct: 15,
  avoidMotorway: false,
  avoidToll: false,
  departAt: null,
  stops: [],
};

describe('routeUrlQuery', () => {
  it('writes the trip under the stable key spelling', () => {
    // The spelling is a compatibility surface: links carrying these keys are
    // shared, so a renamed key breaks every trip already in the wild.
    expect(routeUrlQuery(VIEW)).toBe(
      '?a=43.60465,1.44421&al=Toulouse&d=44.8378,-0.5792&dl=Bordeaux%20centre' +
        '&f=diesel&m=balanced&v=car&t=50&c=6.5&tp=70&ap=15',
    );
  });

  it('writes nothing while no endpoint is set — a bare /route stays bare', () => {
    expect(
      routeUrlQuery({
        ...VIEW,
        fromPoint: null,
        fromLabel: '',
        fromIsCurrentPosition: true,
        toPoint: null,
        toLabel: '',
      }),
    ).toBe('');
  });

  it('never writes the departure of a « My position » trip', () => {
    const q = routeUrlQuery({
      ...VIEW,
      fromIsCurrentPosition: true,
    });
    expect(q).not.toContain('a=');
    expect(q).not.toContain('al=');
    expect(q).toContain('d=44.8378,-0.5792');
  });

  it('always writes the trip assumptions, so the link does not inherit the reader settings', () => {
    const q = routeUrlQuery({ ...VIEW, fuel: 'e85', vehicle: 'motorcycle', tank: 15 });
    expect(q).toContain('f=e85');
    expect(q).toContain('v=motorcycle');
    expect(q).toContain('t=15');
    expect(q).toContain('m=balanced');
    expect(q).toContain('tp=70');
  });

  it('writes the avoid flags only when one is on', () => {
    expect(routeUrlQuery(VIEW)).not.toContain('x=');
    expect(routeUrlQuery({ ...VIEW, avoidToll: true })).toContain('x=toll');
    expect(routeUrlQuery({ ...VIEW, avoidMotorway: true, avoidToll: true })).toContain(
      'x=motorway,toll',
    );
  });

  it('carries a typed-but-never-picked endpoint as its label alone', () => {
    const q = routeUrlQuery({ ...VIEW, toPoint: null, toLabel: 'Bordeaux' });
    expect(q).not.toContain('d=');
    expect(q).toContain('dl=Bordeaux');
  });

  it('caps a label a hand-edited link could inflate', () => {
    const q = routeUrlQuery({ ...VIEW, toLabel: 'x'.repeat(500) });
    expect(q).toContain(`dl=${'x'.repeat(120)}&`);
  });
});

describe('the stops of a link', () => {
  const read = (s: string) => parseRouteUrl(`?d=44.8378,-0.5792&s=${s}`).stops;

  it('are written only when there are some, and read back', () => {
    expect(routeUrlQuery(VIEW)).not.toContain('s=');
    const q = routeUrlQuery({ ...VIEW, stops: ['fr-63201001', 'es-1234'] });
    expect(q).toContain('&s=fr-63201001,es-1234');
    expect(parseRouteUrl(q).stops).toEqual(['fr-63201001', 'es-1234']);
    expect(parseRouteUrl(routeUrlQuery(VIEW)).stops).toEqual([]);
  });

  it('are checked one by one', () => {
    expect(read('fr-1, es-2 ,,fr-1')).toEqual(['fr-1', 'es-2']);
    expect(read('<b>,__proto__,fr-1/2,' + 'x'.repeat(60))).toEqual([]);
    expect(routeUrlQuery({ ...VIEW, stops: ['es-40.1,-3.2'] })).not.toContain('s=');
  });

  it('are twelve at most', () => {
    const ids = Array.from({ length: 13 }, (_, i) => `fr-${i}`);
    expect(read(ids.join(','))).toEqual(ids.slice(0, 12));
    expect(parseRouteUrl(routeUrlQuery({ ...VIEW, stops: ids })).stops).toHaveLength(12);
  });
});

describe('parseRouteUrl', () => {
  it('round-trips a query it wrote itself', () => {
    expect(parseRouteUrl(routeUrlQuery(VIEW))).toEqual({
      fromPoint: { lat: 43.60465, lng: 1.44421 },
      fromLabel: 'Toulouse',
      toPoint: { lat: 44.8378, lng: -0.5792 },
      toLabel: 'Bordeaux centre',
      fuel: 'diesel',
      mode: 'balanced',
      vehicle: 'car',
      tank: 50,
      consumption: 6.5,
      startTankPct: 70,
      arrivalTankPct: 15,
      avoidMotorway: null,
      avoidToll: null,
      departAt: null,
      stops: [],
    });
  });

  it('round-trips the avoid flags', () => {
    const parsed = parseRouteUrl(routeUrlQuery({ ...VIEW, avoidToll: true }));
    expect(parsed.avoidToll).toBe(true);
    expect(parsed.avoidMotorway).toBe(false);
  });

  it('reads nothing from an empty query', () => {
    expect(parseRouteUrl('')).toEqual({
      fromPoint: null,
      fromLabel: null,
      toPoint: null,
      toLabel: null,
      fuel: null,
      mode: null,
      vehicle: null,
      tank: null,
      consumption: null,
      startTankPct: null,
      arrivalTankPct: null,
      avoidMotorway: null,
      avoidToll: null,
      departAt: null,
      stops: [],
    });
  });

  it('ignores coordinates that are not on Earth', () => {
    expect(parseRouteUrl('?d=91,1.4').toPoint).toBeNull();
    expect(parseRouteUrl('?d=43.6,181').toPoint).toBeNull();
    expect(parseRouteUrl('?d=nord,ouest').toPoint).toBeNull();
    expect(parseRouteUrl('?a=43.6').fromPoint).toBeNull();
  });

  it('keeps a label whose coordinates were dropped, and vice versa', () => {
    const parsed = parseRouteUrl('?d=91,1.4&dl=Bordeaux');
    expect(parsed.toPoint).toBeNull();
    expect(parsed.toLabel).toBe('Bordeaux');
    expect(parseRouteUrl('?d=44.8,-0.5').toLabel).toBeNull();
  });

  it('only accepts a known strategy', () => {
    expect(parseRouteUrl('?m=price').mode).toBe('price');
    expect(parseRouteUrl('?m=fastest').mode).toBeNull();
  });

  it('only accepts a known vehicle, migrating the legacy id', () => {
    expect(parseRouteUrl('?v=motorcycle').vehicle).toBe('motorcycle');
    expect(parseRouteUrl('?v=moto').vehicle).toBe('motorcycle');
    expect(parseRouteUrl('?v=truck').vehicle).toBeNull();
  });

  it('keeps f meaning what it means on the map, legacy ids included', () => {
    expect(parseRouteUrl('?f=e85').fuel).toBe('e85');
    expect(parseRouteUrl('?f=gazole').fuel).toBe('diesel');
    expect(parseRouteUrl('?f=kerosene').fuel).toBeNull();
  });

  it('clamps the vehicle numbers to what the sliders can set', () => {
    expect(parseRouteUrl('?t=500').tank).toBe(100);
    expect(parseRouteUrl('?t=1').tank).toBe(5);
    expect(parseRouteUrl('?c=99').consumption).toBe(20);
    expect(parseRouteUrl('?tp=200').startTankPct).toBe(100);
    expect(parseRouteUrl('?tp=0').startTankPct).toBe(10);
    expect(parseRouteUrl('?ap=200').arrivalTankPct).toBe(80);
    expect(parseRouteUrl('?ap=-5').arrivalTankPct).toBe(0);
    expect(parseRouteUrl('?t=abc').tank).toBeNull();
  });

  it('reads the avoid flags as OFF when x names neither', () => {
    expect(parseRouteUrl('?x=motorway').avoidMotorway).toBe(true);
    expect(parseRouteUrl('?x=motorway').avoidToll).toBe(false);
    expect(parseRouteUrl('?x=').avoidMotorway).toBe(false);
    expect(parseRouteUrl('?x=ferry').avoidToll).toBe(false);
  });

  it('caps a label a hand-edited link could inflate', () => {
    expect(parseRouteUrl(`?dl=${'y'.repeat(500)}`).toLabel).toHaveLength(120);
  });
});

describe('routeScreenFromUrl', () => {
  it('lands the ribbon path on the ribbon as soon as a destination is resolvable', () => {
    expect(routeScreenFromUrl(true, parseRouteUrl('?d=44.8,-0.5'))).toBe('route');
    expect(routeScreenFromUrl(true, parseRouteUrl('?dl=Bordeaux'))).toBe('route');
  });

  it('degrades a ribbon link without a destination to the setup form', () => {
    expect(routeScreenFromUrl(true, parseRouteUrl(''))).toBe('routeSetup');
    expect(routeScreenFromUrl(true, parseRouteUrl('?a=43.6,1.4&f=diesel'))).toBe('routeSetup');
    expect(routeScreenFromUrl(true, parseRouteUrl('?d=91,999'))).toBe('routeSetup');
  });

  it('lands /route on the ribbon only when the query spells the whole trip', () => {
    expect(routeScreenFromUrl(false, parseRouteUrl('?a=43.6,1.4&d=44.8,-0.5'))).toBe('route');
    // A destination and no departure opens the form, pre-filled — the
    // departure defaults to « My position », never to an error
    expect(routeScreenFromUrl(false, parseRouteUrl('?d=44.8,-0.5'))).toBe('routeSetup');
    expect(routeScreenFromUrl(false, parseRouteUrl(''))).toBe('routeSetup');
  });
});

describe('coordinateLabel', () => {
  it('renders a point the way the link spells it', () => {
    expect(coordinateLabel({ lat: 43.604652, lng: 1.444209 })).toBe('43.60465, 1.44421');
    expect(coordinateLabel({ lat: 43.6, lng: 1.4 })).toBe('43.6, 1.4');
  });
});

describe('tripEnds', () => {
  it('leaves the departure to the position when the link names none', () => {
    const ends = tripEnds(parseRouteUrl('?d=44.8,-0.5&dl=Bordeaux'));
    expect(ends).toMatchObject({ named: true, ready: true, fromIsCurrentPosition: true, toText: 'Bordeaux' });
  });

  it('shows coordinates where there is no label', () => {
    expect(tripEnds(parseRouteUrl('?a=43.6,1.4&d=44.8,-0.5'))).toMatchObject({
      ready: true, fromIsCurrentPosition: false, fromText: '43.6, 1.4', toText: '44.8, -0.5',
    });
  });

  it('is not ready while a label has to be looked up', () => {
    expect(tripEnds(parseRouteUrl('?dl=Bordeaux'))).toMatchObject({ named: true, ready: false });
    expect(tripEnds(parseRouteUrl('?al=Albi&d=44.8,-0.5'))).toMatchObject({ named: true, ready: false });
    expect(tripEnds(parseRouteUrl('?a=43.6,1.4'))).toMatchObject({ named: false, ready: false });
  });
});

describe('the time of departure', () => {
  const now = new Date(2026, 11, 24, 23, 0).getTime();
  const departAt = new Date(2026, 11, 26, 8, 0).getTime();

  it('rides in the link, and only once set', () => {
    const q = routeUrlQuery({ ...VIEW, departAt });
    expect(q).toContain('&h=2026-12-26T08:00');
    expect(parseRouteUrl(q, now).departAt).toBe(departAt);
    expect(routeUrlQuery(VIEW)).not.toContain('h=');
  });

  it('reads as now once gone by', () => {
    expect(parseRouteUrl('?d=44.8,-0.5&h=2026-12-26T08:00', departAt + 60_000).departAt).toBeNull();
  });
});
