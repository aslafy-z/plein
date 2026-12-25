import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodePolyline6, RealRouteProvider } from './OsrmRouteProvider';
import { TravelMatrixUnsupportedError } from '../types';
import type { GeoPoint } from '../../lib/geo';

// Valhalla returns its leg shapes as Google-encoded polylines at 1e-6
// precision. The decoder is the only thing standing between that string and
// the route drawn on the map, so it gets pinned against a reference encoder.

/** Reference Google polyline encoder, 1e-6 precision */
function encodePolyline6(points: GeoPoint[]): string {
  let out = '';
  let lat = 0;
  let lng = 0;
  const chunk = (value: number) => {
    let v = value < 0 ? ~(value << 1) : value << 1;
    while (v >= 0x20) {
      out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
      v >>= 5;
    }
    out += String.fromCharCode(v + 63);
  };
  for (const p of points) {
    const la = Math.round(p.lat * 1e6);
    const ln = Math.round(p.lng * 1e6);
    chunk(la - lat);
    chunk(ln - lng);
    lat = la;
    lng = ln;
  }
  return out;
}

describe('decodePolyline6', () => {
  it('decodes the reference Google shape at 1e-6 precision', () => {
    // The polyline-algorithm example, read with six decimals instead of five
    expect(decodePolyline6('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual([
      { lat: 3.85, lng: -12.02 },
      { lat: 4.07, lng: -12.095 },
      { lat: 4.3252, lng: -12.6453 },
    ]);
  });

  it('round-trips a route shape through the reference encoder', () => {
    // Toulouse → Montauban, roughly
    const shape: GeoPoint[] = [
      { lat: 43.604652, lng: 1.444209 },
      { lat: 43.658, lng: 1.401234 },
      { lat: 43.712345, lng: 1.3599 },
      { lat: 43.9, lng: 1.2 },
      { lat: 44.017584, lng: 1.355166 },
    ];
    const decoded = decodePolyline6(encodePolyline6(shape));
    expect(decoded).toHaveLength(shape.length);
    decoded.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(shape[i].lat, 6);
      expect(p.lng).toBeCloseTo(shape[i].lng, 6);
    });
  });

  it('round-trips coordinates on both sides of both axes', () => {
    const shape: GeoPoint[] = [
      { lat: 0, lng: 0 },
      { lat: -33.868, lng: 151.209 },
      { lat: 64.1466, lng: -21.9426 },
      { lat: -0.000001, lng: 0.000001 },
    ];
    const decoded = decodePolyline6(encodePolyline6(shape));
    decoded.forEach((p, i) => {
      expect(p.lat).toBeCloseTo(shape[i].lat, 6);
      expect(p.lng).toBeCloseTo(shape[i].lng, 6);
    });
  });

  it('keeps consecutive identical vertices instead of collapsing them', () => {
    const shape: GeoPoint[] = [
      { lat: 43.6, lng: 1.44 },
      { lat: 43.6, lng: 1.44 },
      { lat: 43.61, lng: 1.45 },
    ];
    expect(decodePolyline6(encodePolyline6(shape))).toHaveLength(3);
  });

  it('decodes a single vertex, and nothing at all from an empty shape', () => {
    expect(decodePolyline6(encodePolyline6([{ lat: 43.604652, lng: 1.444209 }]))).toEqual([
      { lat: 43.604652, lng: 1.444209 },
    ]);
    expect(decodePolyline6('')).toEqual([]);
  });
});

// The public Valhalla instance refuses any matrix whose points lie more than
// 150 km apart. That is a limit, not an outage: the provider must say
// « unsupported » — and must not send the request it knows will be refused.
describe('getTravelMatrix on Valhalla', () => {
  const PARIS: GeoPoint = { lat: 48.8566, lng: 2.3522 };
  const LYON: GeoPoint = { lat: 45.764, lng: 4.8357 };
  const MARSEILLE: GeoPoint = { lat: 43.2965, lng: 5.3698 };
  const TOULOUSE: GeoPoint = { lat: 43.6045, lng: 1.444 };
  const MONTAUBAN: GeoPoint = { lat: 44.0176, lng: 1.355 };
  const provider = new RealRouteProvider();

  const stubFetch = (status: number, body: unknown) => {
    const fetchMock = vi.fn(async (_url: string) => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports a matrix over the distance limit as unsupported without sending it', async () => {
    const fetchMock = stubFetch(200, {});
    for (const options of [{ avoidMotorway: true }, { avoidToll: true }, { vehicle: 'motorcycle' as const }]) {
      await expect(
        provider.getTravelMatrix([PARIS, LYON, MARSEILLE], options),
      ).rejects.toBeInstanceOf(TravelMatrixUnsupportedError);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends the ends of a trip to about 10 m, and the stations as they are', async () => {
    const home = { lat: 43.604529, lng: 1.444092 };
    const station = { lat: 43.61231, lng: 1.42346 };
    const fetchMock = stubFetch(500, {});
    await provider.getReachMatrix(home, [station]).catch(() => null);
    await provider.getTravelMatrix([home, station, home]).catch(() => null);
    await provider.getTravelMatrix([home, station, home], { avoidToll: true }).catch(() => null);
    await provider.getRoute(home, MONTAUBAN).catch(() => null);

    const sent = fetchMock.mock.calls.map(([url]) => decodeURIComponent(url));
    expect(sent).toHaveLength(5);
    for (const url of sent) {
      expect(url).toContain('43.6045');
      expect(url).not.toMatch(/43\.60452|1\.44409/);
    }
    for (const url of sent.slice(0, 2)) expect(url).toContain('1.42346,43.61231');
  });

  it('still asks Valhalla for a matrix under the limit', async () => {
    const cell = { distance: 50, time: 3000 };
    const fetchMock = stubFetch(200, { sources_to_targets: [[cell, cell], [cell, cell]] });
    const cells = await provider.getTravelMatrix([TOULOUSE, MONTAUBAN], { avoidToll: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('sources_to_targets');
    expect(cells[0][1]).toEqual({ distanceKm: 50, durationMin: 50 });
  });

  it('maps the server-side distance-limit refusal (400, error_code 154) to unsupported', async () => {
    stubFetch(400, {
      error_code: 154,
      error: 'Path distance exceeds the max distance limit: 150000 meters',
      status_code: 400,
      status: 'Bad Request',
    });
    await expect(
      provider.getTravelMatrix([TOULOUSE, MONTAUBAN], { avoidToll: true }),
    ).rejects.toBeInstanceOf(TravelMatrixUnsupportedError);
  });

  it('keeps every other failure a plain error', async () => {
    stubFetch(400, { error_code: 171, error: 'No suitable edges near location' });
    const other = provider.getTravelMatrix([TOULOUSE, MONTAUBAN], { avoidToll: true });
    await expect(other).rejects.toThrow('Valhalla HTTP 400');
    await expect(other).rejects.not.toBeInstanceOf(TravelMatrixUnsupportedError);
    stubFetch(429, {});
    await expect(
      provider.getTravelMatrix([TOULOUSE, MONTAUBAN], { avoidToll: true }),
    ).rejects.not.toBeInstanceOf(TravelMatrixUnsupportedError);
  });

  it('leaves the OSRM path alone: a long plain-car trip is still requested', async () => {
    const fetchMock = stubFetch(200, { code: 'Ok', distances: [[0, 1], [1, 0]], durations: [[0, 60], [60, 0]] });
    await provider.getTravelMatrix([PARIS, MARSEILLE]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toContain('/table/');
  });
});

describe('getRoute, OSRM backed up by Valhalla', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  const osrmOk = {
    ok: true,
    status: 200,
    json: async () => ({
      code: 'Ok',
      routes: [
        {
          distance: 245_000,
          duration: 9_000,
          // As close together as the points of a road
          geometry: { coordinates: Array.from({ length: 101 }, (_, i) => [1.44 - 0.0202 * i, 43.6 + 0.0124 * i]) },
        },
      ],
    }),
  };
  const valhallaOk = {
    ok: true,
    status: 200,
    json: async () => ({
      trip: {
        summary: { length: 250, time: 9_600 },
        legs: [{ shape: encodePolyline6([{ lat: 43.6, lng: 1.44 }, { lat: 44.84, lng: -0.58 }]) }],
      },
    }),
  };

  type Answer = { ok: boolean; status: number; json?: () => Promise<unknown> } | 'network' | 'hang';

  /** Script each engine; records which were asked, in order */
  function stubEngines(osrm: Answer, valhalla: Answer) {
    const asked: string[] = [];
    vi.stubGlobal('fetch', (input: string) => {
      const engine = String(input).includes('/route/v1/') ? 'osrm' : 'valhalla';
      asked.push(engine);
      const answer = engine === 'osrm' ? osrm : valhalla;
      if (answer === 'hang') return new Promise(() => {});
      if (answer === 'network') return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(answer);
    });
    return asked;
  }

  // The provider memoizes routes per endpoints: every test takes its own trip
  let trip = 0;
  const endpoints = (): [GeoPoint, GeoPoint] => {
    trip++;
    return [{ lat: 43.6 + trip / 1000, lng: 1.44 }, { lat: 44.84, lng: -0.58 }];
  };

  it('never asks Valhalla when OSRM answers', async () => {
    const asked = stubEngines(osrmOk, valhallaOk);

    const route = await new RealRouteProvider().getRoute(...endpoints());

    expect(route.distanceKm).toBe(245);
    expect(asked).toEqual(['osrm']);
  });

  it.each<[string, Answer]>([
    ['is unreachable', 'network'],
    ['answers 502', { ok: false, status: 502 }],
    ['answers 429', { ok: false, status: 429 }],
  ])('answers from Valhalla when OSRM %s', async (_label, osrm) => {
    const asked = stubEngines(osrm, valhallaOk);

    const route = await new RealRouteProvider().getRoute(...endpoints());

    expect(route.distanceKm).toBe(250);
    expect(route.durationMin).toBe(160);
    expect(route.polyline).toHaveLength(2);
    expect(asked).toEqual(['osrm', 'valhalla']);
  });

  it('asks Valhalla too once OSRM has been silent for a while, and takes its answer', async () => {
    vi.useFakeTimers();
    const asked = stubEngines('hang', valhallaOk);

    const pending = new RealRouteProvider().getRoute(...endpoints());
    await vi.advanceTimersByTimeAsync(3000);
    expect(asked).toEqual(['osrm']);
    await vi.advanceTimersByTimeAsync(1000);
    const route = await pending;

    expect(route.distanceKm).toBe(250);
    expect(asked).toEqual(['osrm', 'valhalla']);
  });

  describe('an end moved to another road', () => {
    const CADIZ: GeoPoint = { lat: 36.53, lng: -6.29 };
    const LAS_PALMAS: GeoPoint = { lat: 28.12, lng: -15.41 };
    const SAGRES: GeoPoint = { lat: 37.02, lng: -9 };
    const osrmMoved = (metres: number): Answer => ({
      ...osrmOk,
      json: async () => ({ ...(await osrmOk.json()), waypoints: [{ distance: 3 }, { distance: metres }] }),
    });
    const valhallaTo = (end: GeoPoint): Answer => ({
      ...valhallaOk,
      json: async () => ({
        trip: { summary: { length: 1389, time: 9_600 }, legs: [{ shape: encodePolyline6([CADIZ, end]) }] },
      }),
    });

    it('by 22 km: Valhalla answers', async () => {
      const asked = stubEngines(osrmMoved(22_697), valhallaOk);
      expect((await new RealRouteProvider().getRoute(...endpoints())).distanceKm).toBe(250);
      expect(asked).toEqual(['osrm', 'valhalla']);
    });

    it('by 90 m: OSRM is right', async () => {
      const asked = stubEngines(osrmMoved(90), valhallaOk);
      expect((await new RealRouteProvider().getRoute(...endpoints())).distanceKm).toBe(245);
      expect(asked).toEqual(['osrm']);
    });

    it('by both engines: there is no route, never one that ends elsewhere', async () => {
      stubEngines(osrmMoved(1_156_344), valhallaTo(SAGRES));
      await expect(new RealRouteProvider().getRoute(CADIZ, LAS_PALMAS)).rejects.toThrow('far from any road');
      stubEngines(osrmMoved(1_156_344), valhallaTo(LAS_PALMAS));
      expect((await new RealRouteProvider().getRoute(CADIZ, LAS_PALMAS)).distanceKm).toBe(1389);
    });

    it('leaves the matrix to the estimate, and the station without a road distance', async () => {
      const cells = [[0, 425_755, 9_000], [425_755, 0, 9_000], [9_000, 9_000, 0]];
      const ends = [{ distance: 3 }, { distance: 1_156_344 }, { distance: 20 }];
      vi.stubGlobal('fetch', async () => ({
        ok: true,
        status: 200,
        json: async () => ({ code: 'Ok', distances: cells, durations: cells, sources: ends, destinations: ends }),
      }));
      const provider = new RealRouteProvider();
      await expect(provider.getTravelMatrix([CADIZ, LAS_PALMAS, SAGRES])).rejects.toBeInstanceOf(
        TravelMatrixUnsupportedError,
      );
      expect(await provider.getReachMatrix(CADIZ, [LAS_PALMAS, SAGRES])).toEqual([
        null,
        { distanceKm: 9, durationMin: 150 },
      ]);
    });
  });

  describe('a trip with a ferry', () => {
    const NICE: GeoPoint = { lat: 43.7, lng: 7.28 };
    const BASTIA: GeoPoint = { lat: 42.7, lng: 9.45 };
    const json = (body: unknown): Answer => ({ ok: true, status: 200, json: async () => body });
    /** One answer for the line, one for the steps */
    function stubTwo(line: Answer, steps: Answer) {
      const urls: string[] = [];
      vi.stubGlobal('fetch', (input: string) => {
        urls.push(String(input));
        const answer = /steps=true|maneuvers/.test(input) ? steps : line;
        return answer === 'network' ? Promise.reject(new TypeError('Failed to fetch')) : Promise.resolve(answer);
      });
      return urls;
    }
    const osrmLine = json({
      code: 'Ok',
      routes: [{ distance: 260_000, duration: 28_000, geometry: { coordinates: [[7.28, 43.7], [9.45, 42.7]] } }],
    });
    const osrmSteps = json({
      code: 'Ok',
      routes: [{ legs: [{ steps: [
        { mode: 'driving', distance: 10_000, duration: 500 },
        { mode: 'ferry', distance: 240_000, duration: 27_000 },
        { mode: 'driving', distance: 10_000, duration: 500 },
      ] }] }],
    });
    const crossings = [{ fromKm: 10, toKm: 250, durationMin: 450 }];
    let nth = 0;
    const from = () => ({ ...NICE, lat: NICE.lat + ++nth / 1000 });

    it('asks OSRM for the steps, only when the line jumps', async () => {
      const urls = stubTwo(osrmLine, osrmSteps);
      expect((await new RealRouteProvider().getRoute(from(), BASTIA)).crossings).toEqual(crossings);
      expect(urls).toHaveLength(2);

      const road = Array.from({ length: 101 }, (_, i) => [7.28 + 2.17 * (i / 100), 43.7 - i / 100]);
      const quiet = stubTwo(
        json({ code: 'Ok', routes: [{ distance: 260_000, duration: 9_000, geometry: { coordinates: road } }] }),
        osrmSteps,
      );
      expect((await new RealRouteProvider().getRoute(from(), BASTIA)).crossings).toBeUndefined();
      expect(quiet).toHaveLength(1);
    });

    it('reads the maneuvers of Valhalla when its trip has a ferry', async () => {
      const urls = stubTwo(
        json({ trip: {
          summary: { length: 260, time: 28_000, has_ferry: true },
          legs: [{ shape: encodePolyline6([NICE, BASTIA]) }],
        } }),
        json({ trip: { legs: [{ maneuvers: [
          { type: 1, length: 10, time: 500 },
          { type: 28, length: 240, time: 27_000 },
          { type: 29, length: 10, time: 500 },
        ] }] } }),
      );
      const route = await new RealRouteProvider().getRoute(from(), BASTIA, { avoidToll: true });
      expect(route.crossings).toEqual(crossings);
      expect(urls).toHaveLength(2);
    });

    it('is a trip all the same when the steps do not come', async () => {
      stubTwo(osrmLine, 'network');
      const route = await new RealRouteProvider().getRoute(from(), BASTIA);
      expect(route.distanceKm).toBe(260);
      expect(route.crossings).toBeUndefined();
    });

    it('asks again for ferries that got no answer, and keeps the trip once they did', async () => {
      const provider = new RealRouteProvider();
      const start = from();
      stubTwo(osrmLine, { ok: false, status: 429 });
      expect((await provider.getRoute(start, BASTIA)).crossings).toBeUndefined();

      const urls = stubTwo(osrmLine, osrmSteps);
      expect((await provider.getRoute(start, BASTIA)).crossings).toEqual(crossings);
      expect(urls).toHaveLength(2);
      expect((await provider.getRoute(start, BASTIA)).crossings).toEqual(crossings);
      expect(urls).toHaveLength(2);
    });
  });

  it('fails on the OSRM error when both engines are down', async () => {
    const asked = stubEngines({ ok: false, status: 503 }, 'network');

    await expect(new RealRouteProvider().getRoute(...endpoints())).rejects.toThrow('OSRM HTTP 503');

    expect(asked).toEqual(['osrm', 'valhalla']);
  });

  it('keeps the avoid options on Valhalla alone: OSRM cannot honour them', async () => {
    const asked = stubEngines(osrmOk, { ok: false, status: 503 });

    await expect(
      new RealRouteProvider().getRoute(...endpoints(), { avoidToll: true }),
    ).rejects.toThrow('Valhalla HTTP 503');

    expect(asked).toEqual(['valhalla']);
  });
});
