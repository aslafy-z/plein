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
