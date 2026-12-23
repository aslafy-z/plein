import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FILE from '../../../public/stations-lu.json?raw';
import { luCoversAlong, luCoversNear, pricesOn, toStation, type LuStationRow } from './LuStationsProvider';

const HEAD =
  'DATAFLOW,MEASURE,UNIT_MEASURE,FREQ,MOTOR_ENERGY,COMMON_PRODUCT,TIME_PERIOD,OBS_VALUE,UNIT_MULT';
const row = (product: string, day: string, value: string) =>
  `LU1:DSD_PRIX_ESSENCE@DF_E5301(1.0),PRIX,EUR_LI,I,${product},_Z,${day},${value},0`;
const CITY = { lat: 49.6117, lng: 6.13 };
const ROWS = (JSON.parse(FILE) as { stations: LuStationRow[] }).stations;

describe('pricesOn', () => {
  it('takes the last price already in force, not the one announced for tomorrow', () => {
    const csv = [
      HEAD,
      row('SP95', '2026-12-24', '1.601'),
      row('SP95', '2026-12-16', '1.558'),
      row('SP95', '2026-12-22', '1.583'),
      row('SP98', '2026-12-22', '1.702'),
    ].join('\r\n');
    expect(pricesOn(csv, '2026-12-23')).toEqual({ e10: 1.583, unleaded98: 1.702 });
    expect(pricesOn(csv, '2026-12-24').e10).toBe(1.601);
  });

  it('reads the semicolons a French browser is answered with', () => {
    const csv = [HEAD, row('DIE', '2026-12-19', '1.745')].join('\r\n').replace(/,/g, ';');
    expect(pricesOn(csv, '2026-12-23')).toEqual({ diesel: 1.745 });
  });

  it('ignores a missing price and refuses a table it does not know', () => {
    expect(pricesOn([HEAD, row('DIE', '2026-12-19', '')].join('\n'), '2026-12-23')).toEqual({});
    expect(() => pricesOn('<html>', '2026-12-23')).toThrow('unknown columns');
  });
});

describe('toStation', () => {
  const prices = { diesel: 1.745, e10: 1.583, lpg: 0.861 };

  it('gives every station the maximum price, and LPG where it is sold', () => {
    const plain = toStation({ id: 'n1', ...CITY, brand: 'Aral', city: 'Luxembourg' }, prices);
    expect(plain).toMatchObject({ id: 'lu-n1', name: 'Aral · Luxembourg', hours: undefined });
    expect(plain.prices).toEqual({
      diesel: { value: 1.745, maximum: true },
      e10: { value: 1.583, maximum: true },
    });
    const lpg = toStation({ id: 'n2', ...CITY, city: 'Luxembourg', lpg: true, open24h: true }, prices);
    expect(lpg.prices.lpg?.value).toBe(0.861);
    expect(lpg.hours?.auto24).toBe(true);
  });
});

describe('the station list', () => {
  it('is whole, inside the country, with no station twice', () => {
    expect(ROWS.length).toBeGreaterThan(180);
    expect(new Set(ROWS.map((r) => r.id)).size).toBe(ROWS.length);
    expect(ROWS.every((r) => r.city && luCoversNear(r, 0))).toBe(true);
  });
});

describe('coverage', () => {
  it('holds the border towns and leaves Paris out', () => {
    expect(luCoversNear({ lat: 49.36, lng: 6.17 }, 5)).toBe(true); // Thionville
    expect(luCoversNear({ lat: 48.85, lng: 2.35 }, 25)).toBe(false);
    expect(luCoversAlong([{ lat: 49.12, lng: 6.18 }, CITY], 5)).toBe(true);
  });
});

describe('LuStationsProvider', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers({ now: new Date('2026-12-23T12:00:00Z'), toFake: ['Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('reads the prices once for callers arriving together, nearest station first', async () => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url);
      if (url === '/stations-lu.json') return new Response(FILE);
      const product = url.includes('E5302') ? 'DIE' : url.includes('E5305') ? 'LPG' : 'SP95';
      return new Response([HEAD, row(product, '2026-12-22', '1.5')].join('\n'));
    });
    const { LuStationsProvider } = await import('./LuStationsProvider');
    const provider = new LuStationsProvider();
    const [near] = await Promise.all([
      provider.getStationsNear(CITY, 5),
      provider.getStationsNear(CITY, 10),
    ]);
    expect(asked).toHaveLength(4);
    expect(near.length).toBeGreaterThan(10);
    const km = near.map((s) => Math.hypot(s.lat - CITY.lat, (s.lng - CITY.lng) * 0.65));
    expect(km[0]).toBeLessThan(km[km.length - 1]);
  });

  it('fails as a whole when a price table does not answer', async () => {
    vi.stubGlobal('fetch', async (url: string) =>
      url === '/stations-lu.json' ? new Response(FILE) : new Response('', { status: 503 }),
    );
    const { LuStationsProvider } = await import('./LuStationsProvider');
    await expect(new LuStationsProvider().getStationsNear(CITY, 5)).rejects.toThrow('503');
  });
});
