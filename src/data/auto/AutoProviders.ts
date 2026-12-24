// « Automatic » — every real source rendered on the same map.
// Each source is queried only when its coverage area can intersect the
// searched zone / route corridor, so a Toulouse map costs zero Spanish
// requests and a Madrid one zero French requests, while the border shows
// several countries at once. A source that fails takes only its own stations
// with it: the others' are returned and `onMissing` names the country, so the
// caller can say the answer is incomplete and keep asking. The call rejects
// when no station came back at all, which hands over to the store's failure
// path (painted data kept, error shown).
import type { GeoPoint } from '../../lib/geo';
import { NEAR_CAP } from '../nearCap';
import { haversineKm, nearestOnPolyline } from '../../lib/geo';
import type {
  GeocodeCountry,
  GeocodeProvider,
  GeocodeResult,
  GeocodeSearchOptions,
  RouteFetchOptions,
  SourceCapabilities,
  Station,
  StationsFetchOptions,
  StationsProvider,
} from '../types';
import type { StationCountry } from '../stationIds';
import { FrStationsProvider } from '../fr/FrStationsProvider';
import { BanGeocodeProvider } from '../fr/BanGeocodeProvider';
import { GeopfPoiGeocodeProvider } from '../fr/GeopfPoiGeocodeProvider';
import { EsStationsProvider, esCoversAlong, esCoversNear } from '../es/EsStationsProvider';
import { CartoCiudadGeocodeProvider } from '../es/CartoCiudadGeocodeProvider';
import { AdStationsProvider, adCoversAlong, adCoversNear } from '../ad/AdStationsProvider';
import { AdGeocodeProvider } from '../ad/AdGeocodeProvider';
import { PtStationsProvider, ptCoversAlong, ptCoversNear } from '../pt/PtStationsProvider';
import { LuStationsProvider, luCoversAlong, luCoversNear } from '../lu/LuStationsProvider';
import {
  PHOTON_ANDORRA,
  PHOTON_FRANCE,
  PHOTON_LUXEMBOURG,
  PHOTON_SPAIN,
  AbroadGeocodeProvider,
  PhotonGeocodeProvider,
} from '../pt/PhotonGeocodeProvider';
import { BackedUpGeocodeProvider } from '../geocodeBackup';
import { isName, mergeByKind, placeAbroad, queryCoverage, withoutCentre, withoutShorthand } from '../geocodeRank';
import type { TownMatch } from '../townNames';

// ── French flux coverage ─────────────────────────────────────────────────────
// The gouv flux serves métropole + DOM; the ODS API filters geographically
// server-side, so gating here only avoids pointless requests — but a zone the
// circles miss gets NO French request at all, and its empty answer is cached as
// a success. Every territory the flux serves needs its own circle: the
// mainland one stops ~50 km short of Calvi and ~170 km short of Bonifacio, and
// Saint-Martin / Saint-Barthélemy sit ~340 km north-west of the Guadeloupe ·
// Martinique one. [lat, lng, r km]
const FRA_COVERAGE: ReadonlyArray<readonly [number, number, number]> = [
  [46.6, 2.4, 620], // mainland
  [42.15, 9.1, 110], // Corsica
  [15.5, -61.3, 220], // Guadeloupe · Martinique
  [18.0, -62.95, 40], // Saint-Martin · Saint-Barthélemy
  [4.5, -53.0, 320], // Guyane
  [-21.1, 55.5, 80], // La Réunion
  [-12.8, 45.15, 60], // Mayotte
];

export function frCoversNear(center: GeoPoint, radiusKm: number): boolean {
  return FRA_COVERAGE.some(([lat, lng, r]) => haversineKm(center, { lat, lng }) <= r + radiusKm);
}

export function frCoversAlong(polyline: GeoPoint[], corridorKm: number): boolean {
  return FRA_COVERAGE.some(
    ([lat, lng, r]) => nearestOnPolyline({ lat, lng }, polyline).distKm <= r + corridorKm,
  );
}

// ── Stations ─────────────────────────────────────────────────────────────────
// Where two coverage areas overlap (Le Perthus, Irún, the Pas de la Case) the
// merge can hold more than any single source, so it is capped the same way.

/** One country's share of a merged query. */
interface SourceTask {
  country: StationCountry;
  task: Promise<Station[]>;
}

async function mergeSettled(
  tasks: SourceTask[],
  onMissing?: (countries: StationCountry[]) => void,
): Promise<Station[]> {
  const settled = await Promise.allSettled(tasks.map((t) => t.task));
  const merged = settled.flatMap((s) => (s.status === 'fulfilled' ? s.value : []));
  const failed = settled.find((s): s is PromiseRejectedResult => s.status === 'rejected');
  if (!failed) return merged;
  // The coverage circles overlap far past the borders, so a healthy neighbour
  // answering « nothing here » does not stand in for the country that is down.
  if (merged.length === 0) throw failed.reason;
  onMissing?.(tasks.filter((_, i) => settled[i].status === 'rejected').map((t) => t.country));
  return merged;
}

/**
 * Keep the `cap` stations nearest to `center`, mirroring what each source
 * already does on its own result set. Below the cap the list is returned
 * untouched, so a single-source zone keeps the exact order its source chose.
 */
export function capNearest(stations: Station[], center: GeoPoint, cap = NEAR_CAP): Station[] {
  if (stations.length <= cap) return stations;
  return stations
    .map((st) => ({ st, distKm: haversineKm(center, { lat: st.lat, lng: st.lng }) }))
    .sort((a, b) => a.distKm - b.distKm)
    .slice(0, cap)
    .map(({ st }) => st);
}

/** How far from `center` the farthest of `stations` is */
function reachKm(stations: Station[], center: GeoPoint): number {
  return Math.max(0, ...stations.map((st) => haversineKm(center, st)));
}

export class AutoStationsProvider implements StationsProvider {
  readonly id = 'auto' as const;
  readonly capabilities: SourceCapabilities = {
    brands: true,
  };

  private readonly fr = new FrStationsProvider();
  private readonly es = new EsStationsProvider();
  private readonly ad = new AdStationsProvider();
  private readonly pt = new PtStationsProvider();
  private readonly lu = new LuStationsProvider();

  async getStationsNear(
    center: GeoPoint,
    radiusKm: number,
    opts?: StationsFetchOptions,
  ): Promise<Station[]> {
    const sources = [
      { country: 'fr', provider: this.fr, covers: frCoversNear },
      { country: 'es', provider: this.es, covers: esCoversNear },
      { country: 'ad', provider: this.ad, covers: adCoversNear },
      { country: 'pt', provider: this.pt, covers: ptCoversNear },
      { country: 'lu', provider: this.lu, covers: luCoversNear },
    ] as const;
    const asked = sources.filter((source) => source.covers(center, radiusKm));

    // What each source holds so far. The merge is published once all of them
    // have something: a border zone showing one side only would name its
    // cheapest station before having seen the other.
    const shares = asked.map(() => ({ stations: null as Station[] | null, coveredKm: radiusKm }));
    let landed = 0;
    let cutShort = false;
    const publish = () => {
      // The whole answer follows at once, and holds more unless a country
      // failed midway: only its first stations are known, and only from here
      if (!opts?.onPartial || (landed === asked.length && !cutShort)) return;
      // A country down whole leaves no distance the answer is complete to. What
      // another one gave before failing is still handed over, at the very end.
      const incomplete = shares.some((share) => share.stations === null);
      if (incomplete && landed < asked.length) return;
      const all = shares.flatMap((share) => share.stations ?? []);
      const nearest = capNearest(all, center);
      opts.onPartial(
        nearest,
        incomplete
          ? 0
          : Math.min(
              ...shares.map((share) => share.coveredKm),
              nearest.length < all.length ? reachKm(nearest, center) : radiusKm,
            ),
      );
    };
    const tasks: SourceTask[] = asked.map(({ country, provider }, i) => {
      const share = shares[i];
      let cappedKm = radiusKm;
      const task = provider.getStationsNear(center, radiusKm, {
        ...opts,
        onCapped: (km) => {
          cappedKm = Math.min(cappedKm, km);
          opts?.onCapped?.(km);
        },
        onPartial: (stations, coveredKm) => {
          share.stations = stations;
          share.coveredKm = coveredKm;
          publish();
        },
      });
      task.then(
        (stations) => {
          landed++;
          share.stations = stations;
          share.coveredKm = cappedKm;
          publish();
        },
        // A country that gave nothing keeps an empty share: a merge lacking it
        // is only shown with the notice that names it, at the end
        () => {
          landed++;
          if (share.stations) cutShort = true;
          if (shares.some((other) => other.stations === null)) publish();
        },
      );
      return { country, task };
    });
    const merged = await mergeSettled(tasks, opts?.onMissing);
    const nearest = capNearest(merged, center);
    // The merge's own cut is a cap like a source's: the disc is complete only
    // up to the farthest station kept (a source's own report passes through
    // `opts` untouched, and the caller keeps the smallest).
    if (nearest.length < merged.length) {
      opts?.onCapped?.(reachKm(nearest, center));
    }
    return nearest;
  }

  // No cap on the corridor, deliberately: unlike a disc, a route has no centre
  // to rank against — the natural key (distance to the polyline) would thin the
  // widest part of the corridor rather than its far end, and a positional cut
  // would simply truncate the route. No single source caps its corridor either
  // (fr asks for discs hugging the road, es and ad filter on the corridor itself), so
  // « auto » would be the only source silently dropping stations off a long
  // route. The corridor is already narrow enough to keep the payload sane.
  async getStationsAlong(
    polyline: GeoPoint[],
    corridorKm: number,
    opts?: RouteFetchOptions,
  ): Promise<Station[]> {
    const sub = { onFetchedAt: opts?.onFetchedAt };
    const tasks: SourceTask[] = [];
    if (frCoversAlong(polyline, corridorKm)) {
      tasks.push({ country: 'fr', task: this.fr.getStationsAlong(polyline, corridorKm) });
    }
    if (esCoversAlong(polyline, corridorKm)) {
      tasks.push({ country: 'es', task: this.es.getStationsAlong(polyline, corridorKm, sub) });
    }
    if (adCoversAlong(polyline, corridorKm)) {
      tasks.push({ country: 'ad', task: this.ad.getStationsAlong(polyline, corridorKm, sub) });
    }
    if (ptCoversAlong(polyline, corridorKm)) {
      tasks.push({ country: 'pt', task: this.pt.getStationsAlong(polyline, corridorKm, sub) });
    }
    if (luCoversAlong(polyline, corridorKm)) {
      tasks.push({ country: 'lu', task: this.lu.getStationsAlong(polyline, corridorKm, sub) });
    }
    return mergeSettled(tasks, opts?.onMissing);
  }
}

// ── Geocoding ────────────────────────────────────────────────────────────────
// The suggestion list scrolls, so it is worth carrying more than a screenful —
// five countries answering at once fill six rows with their first hits alone.
const MAX_RESULTS = 15;

/**
 * Merge geocoders that answer at their own pace. One slow source must not hold
 * the suggestions hostage (CartoCiudad has spells where it only answers after
 * its timeout, which used to make the whole search look dead), so what has
 * landed is published through `onPartial` as soon as it lands; the promise
 * resolves once EVERY source has concluded, which is what keeps a view's
 * spinner honest — results are already on screen while it still turns.
 *
 * `lists` are merged in the order given, so pass them in display order. The
 * call throws only when every source failed; when only some did, the survivors
 * are returned and `onIncomplete` says so first — that merge is the best list
 * available, not the answer to the query, and must not be memoized as one.
 *
 * `query` is what the sources were asked: with it the merge puts the results
 * answering more of it first (`queryCoverage`), across sources whose own
 * relevance scores cannot be compared. `lead` is how many of the first lists
 * are the home ones (see `mergeByKind`).
 */
export async function mergeAsTheyLand(
  tasks: readonly Promise<GeocodeResult[]>[],
  onPartial?: (results: GeocodeResult[]) => void,
  onIncomplete?: () => void,
  query?: string,
  lead = 0,
): Promise<GeocodeResult[]> {
  const lists: GeocodeResult[][] = tasks.map(() => []);
  let landed = 0;
  let failed = 0;
  let firstReason: unknown;
  const merged = () => mergeByKind(lists, query, lead).slice(0, MAX_RESULTS);

  await Promise.all(
    tasks.map((task, i) =>
      task.then(
        (value) => {
          lists[i] = value;
          landed++;
          // The last source to land is the promise's own result; publishing it
          // here too would only make every view render the same list twice.
          if (landed + failed < tasks.length) onPartial?.(merged());
        },
        (reason: unknown) => {
          failed++;
          if (firstReason === undefined) firstReason = reason;
        },
      ),
    ),
  );

  if (tasks.length > 0 && failed === tasks.length) throw firstReason;
  if (failed > 0) onIncomplete?.();
  return merged();
}

/** One country's geocoder inside a merged search */
export interface GeocodeSource {
  country: GeocodeCountry;
  provider: GeocodeProvider;
  /** Whether a point is in this country — what makes it the home source */
  covers?(point: GeoPoint): boolean;
}

/**
 * Several countries' geocoders behind one search box: every source is asked at
 * once and the list is `mergeAsTheyLand`'s — by how much of the query a result
 * answers, then by kind, and inside one kind the sources interleave in the
 * order given, so pass them in display order.
 *
 * `findTown` knows the towns by their names in other languages. Its row leads
 * the list, without waiting for a source when the text is certain to mean it.
 * Otherwise (a name begun, or one two towns share) it comes once the home
 * country has answered, after its towns that say the whole text: near Toulouse
 * « Grenade » is the one of Haute-Garonne before the one in Spain. On a map in
 * no covered country, every source counts as home for that. A name only begun
 * never comes before a town, of any country, that the text names whole. A town of
 * the home country asked for by its own name keeps the row and the rank its
 * source gives it.
 *
 * The towns of the countries without prices (`placeAbroad`) wait for the home
 * country as well. Their source is no country's: when it does not answer, the
 * list is the one of the others, and `onAbroadFailed` says so.
 */
export class MergedGeocodeProvider implements GeocodeProvider {
  constructor(
    private readonly sources: readonly GeocodeSource[],
    private readonly findTown?: (query: string) => TownMatch | null,
    /** The towns of the other countries, asked for by a trip only */
    private readonly abroad?: GeocodeProvider,
  ) {}

  search(typed: string, opts?: GeocodeSearchOptions): Promise<GeocodeResult[]> {
    const query = withoutShorthand(withoutCentre(typed));
    // Two ways a merge ends up incomplete, told apart because a view names
    // only the first: a country whose source did not answer at all, and a
    // source that answered with part of its own list (some detail calls
    // failed). The caller hears about it once, whichever way it happened.
    const down = new Set<GeocodeCountry>();
    let partial = false;
    // The country the map is looking at goes first; the others keep the order
    // they were given in. Near a border two of them can claim the point.
    const near = opts?.near;
    const home = near ? this.sources.filter((source) => source.covers?.(near)) : [];
    const ordered = [...home, ...this.sources.filter((source) => !home.includes(source))];
    // Which sources are still out — published before `onPartial` hears about
    // the same landing, since these handlers are attached first.
    const waiting = new Set<GeocodeCountry>(ordered.map((source) => source.country));
    const publishWaiting = () =>
      opts?.onPending?.(
        this.sources.map((source) => source.country).filter((country) => waiting.has(country)),
      );
    publishWaiting();
    const town = this.findTown?.(query) ?? null;
    const isHome = (country: GeocodeCountry) => home.some((source) => source.country === country);
    const known = town !== null && town.local && isHome(town.country);
    const first = town !== null && (town.certain || (isHome(town.country) && !known));
    const leads = first && town.whole;
    const nearest = home.length > 0 ? home : ordered;
    const nearResults = new Set<GeocodeResult>();
    const withTown = (results: GeocodeResult[]): GeocodeResult[] => {
      if (!town) return results;
      // Enter takes the top row: it must not be this one while a nearer town
      // may still answer
      if (!leads && nearest.some((source) => waiting.has(source.country))) return results;
      if (known && results.some(town.covers)) return results;
      const rest = results.filter((r) => !town.covers(r));
      const isNearer = (r: GeocodeResult) =>
        nearResults.has(r) && r.kind === 'locality' && queryCoverage(query, r) === 1;
      const isNamed = (r: GeocodeResult) => r.kind === 'locality' && isName(r.label, query);
      const before = rest.filter((r) => (!first && isNearer(r)) || (!town.whole && isNamed(r)));
      return [...before, town.row, ...rest.filter((r) => !before.includes(r))];
    };
    if (town && leads) opts?.onPartial?.([town.row]);
    const tasks = ordered.map(({ country, provider }) => {
      const task = provider.search(query, {
        onIncomplete: () => {
          partial = true;
        },
      });
      const settle = () => {
        waiting.delete(country);
        publishWaiting();
      };
      task.then(
        (results) => {
          if (nearest.some((source) => source.country === country)) {
            results.forEach((r) => nearResults.add(r));
          }
          settle();
        },
        () => {
          down.add(country);
          settle();
        },
      );
      return task;
    });
    let abroad: GeocodeResult[] = [];
    let latest: GeocodeResult[] = [];
    const withAbroad = (results: GeocodeResult[]): GeocodeResult[] =>
      home.some((source) => waiting.has(source.country))
        ? withTown(results)
        : placeAbroad(withTown(results), abroad, query);
    const onPartial = (results: GeocodeResult[]) => {
      latest = results;
      opts?.onPartial?.(withAbroad(results));
    };
    const abroadLanded =
      this.abroad && opts?.abroad
        ? this.abroad.search(query).then(
            (towns) => {
              abroad = towns;
              if (towns.length > 0) onPartial(latest);
            },
            () => opts.onAbroadFailed?.(),
          )
        : Promise.resolve();
    const merged = mergeAsTheyLand(tasks, onPartial, undefined, query, home.length).catch(
      async (reason: unknown) => {
        await abroadLanded;
        if (town || abroad.length > 0) return [];
        throw reason;
      },
    );
    return merged.then(async (results) => {
      latest = results;
      await abroadLanded;
      if (partial || down.size > 0) {
        opts?.onIncomplete?.(
          this.sources.map((source) => source.country).filter((country) => down.has(country)),
        );
      }
      return withAbroad(results);
    });
  }
}

/**
 * France. The BAN knows addresses and nothing else, so the IGN's points of
 * interest (airports, railway stations, monuments…) are merged next to it.
 * Both are served by the Géoplateforme, which has outages of its own: when the
 * address index does not answer, Photon answers in its place — OpenStreetMap
 * addresses AND named places, so a point-of-interest index that is down at the
 * same time (it usually is) takes nothing away from that answer.
 */
export class FrGeocodeProvider implements GeocodeProvider {
  private readonly addresses = new BanGeocodeProvider();
  private readonly pois = new GeopfPoiGeocodeProvider();
  private readonly backup = new PhotonGeocodeProvider(PHOTON_FRANCE);

  search(query: string, opts?: GeocodeSearchOptions): Promise<GeocodeResult[]> {
    let onBackup = false;
    const addresses = this.addresses.search(query).catch(() => {
      onBackup = true;
      return this.backup.search(query);
    });
    /** Whether the backup answered, once the address side has concluded */
    const covered = addresses.then(
      () => onBackup,
      () => false,
    );
    const pois = this.pois.search(query).catch(async (reason: unknown) => {
      if (await covered) return [];
      throw reason;
    });
    return mergeAsTheyLand([addresses, pois], opts?.onPartial, () => opts?.onIncomplete?.(), query);
  }
}

/** Spain: CartoCiudad, and Photon when it does not answer */
export function esGeocodeProvider(): GeocodeProvider {
  return new BackedUpGeocodeProvider(
    new CartoCiudadGeocodeProvider(),
    new PhotonGeocodeProvider(PHOTON_SPAIN),
  );
}

/** Andorra: the Govern's locators, and Photon when they do not answer */
export function adGeocodeProvider(): GeocodeProvider {
  return new BackedUpGeocodeProvider(
    new AdGeocodeProvider(),
    new PhotonGeocodeProvider(PHOTON_ANDORRA),
  );
}

export class AutoGeocodeProvider extends MergedGeocodeProvider {
  constructor(findTown?: (query: string) => TownMatch | null, language: () => string = () => 'fr') {
    // Inside one kind the country the map is looking at comes first, and the
    // others interleave in the order given here — France, Andorra, Luxembourg,
    // Portugal, Spain — so none of them fills the visible rows on its own.
    const sources: GeocodeSource[] = [
      { country: 'fr', provider: new FrGeocodeProvider(), covers: (p) => frCoversNear(p, 0) },
      { country: 'ad', provider: adGeocodeProvider(), covers: (p) => adCoversNear(p, 0) },
      {
        country: 'lu',
        provider: new PhotonGeocodeProvider(PHOTON_LUXEMBOURG),
        covers: (p) => luCoversNear(p, 0),
      },
      { country: 'pt', provider: new PhotonGeocodeProvider(), covers: (p) => ptCoversNear(p, 0) },
      { country: 'es', provider: esGeocodeProvider(), covers: (p) => esCoversNear(p, 0) },
    ];
    super(
      sources,
      findTown,
      new AbroadGeocodeProvider(sources.map((source) => source.country), language),
    );
  }
}
