// An area fetched while one of its countries was down.
import { haversineKm, type GeoPoint } from '../lib/geo';
import { stationCountry, type StationCountry } from './stationIds';
import type { Station } from './types';

/**
 * `fetched` completed with the stations of the `missing` countries an earlier
 * answer held inside the same disc: their last known prices beat a hole in the
 * map. The result is as old as its oldest part, so `fetchedAt` moves back to
 * the earlier answer as soon as one of its stations is used.
 */
export function carryMissing(
  fetched: { stations: Station[]; fetchedAt: number },
  earlier: { stations: Station[]; fetchedAt: number } | null,
  missing: readonly StationCountry[],
  center: GeoPoint,
  radiusKm: number,
): { stations: Station[]; fetchedAt: number } {
  const carried = (earlier?.stations ?? []).filter((s) => {
    const country = stationCountry(s.id);
    return country != null && missing.includes(country) && haversineKm(center, s) <= radiusKm;
  });
  if (!earlier || carried.length === 0) return fetched;
  return {
    stations: [...fetched.stations, ...carried],
    fetchedAt: Math.min(fetched.fetchedAt, earlier.fetchedAt),
  };
}

/** What one country answered when asked again on its own */
export interface CountryAnswer {
  country: StationCountry;
  stations: Station[];
  fetchedAt: number;
  /** How far from the center its answer is complete */
  coveredKm: number;
}

/** A `standing` incomplete area completed with the countries that `answers` */
export function fillMissing(
  standing: { stations: Station[]; fetchedAt: number },
  area: { center: GeoPoint; radiusKm: number; fetchedAt: number },
  missing: readonly StationCountry[],
  answers: readonly CountryAnswer[],
): { stations: Station[]; fetchedAt: number; radiusKm: number; missing?: StationCountry[] } {
  const answered = new Set(answers.map((a) => a.country));
  const left = missing.filter((country) => !answered.has(country));
  const kept = standing.stations.filter((s) => {
    const country = stationCountry(s.id);
    return country == null || !answered.has(country);
  });
  return {
    stations: [...kept, ...answers.flatMap((a) => a.stations)],
    // The countries still missing may hold older prices, carried over
    fetchedAt: Math.min(
      left.length ? standing.fetchedAt : area.fetchedAt,
      ...answers.map((a) => a.fetchedAt),
    ),
    radiusKm: Math.min(area.radiusKm, ...answers.map((a) => a.coveredKm)),
    missing: left.length ? left : undefined,
  };
}

/** Wait before asking a missing country again, after `tries` that failed */
export function missingRetryMs(tries: number): number {
  return 60_000 * 2 ** tries;
}
