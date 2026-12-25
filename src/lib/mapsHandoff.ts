// « Go there »: the URL that hands a station to a maps app. One rule for
// every app, checked by hand against Google Maps, Waze, Apple Maps and
// OpenStreetMap on a station the gouv flux puts 370 m off its pumps:
//
// - A station sitting on its OSM forecourt (`positionFromPoi`) goes by
//   coordinates, everywhere: every app routed onto the pumps. A name search
//   would only add a detour through « Did you mean » (Google) or a list where
//   other towns and other stations of the brand compete (Apple).
// - Outside France, the source's own position is on the station (a median of
//   7 to 16 m from the OSM forecourt in Portugal and Spain), so it goes by
//   coordinates too.
// - Any other point is the geocode of the French flux, and every app routed it
//   somewhere else without a word (a motorway interchange, a bridge, a
//   parking lot), because each one snaps a point to the nearest road. A
//   branded station with an address goes by name search instead, which found
//   the station, or at worst stopped on a list. Apple can anchor that search
//   on our point (`sll`), Android's geo: URI too; Google's and Waze's links
//   cannot.
// - OpenStreetMap always gets the point: its geocoder finds neither a brand
//   nor a house number, and its address searches landed further off than the
//   point did. It is also the one site that cannot start from « where I am »
//   on its own (neither can the OSRM, GraphHopper or OsmAnd web maps), so it
//   takes the caller's fresh fix as its start: a fixed start beats an empty
//   one there. Every other app locates the user itself and gets no start.
// - Nothing to search for (no brand, or no address) keeps the point: a text
//   search for « Station » would be a lottery.
import { stationCountry } from '../data/stationIds';
import type { Station } from '../data/types';
import type { GeoPoint } from './geo';
import type { MapsSiteId } from '../state/persist';

/** Where « Go there » hands off: a desktop maps site, or Android's geo: chooser */
export type MapsHandoff = MapsSiteId | 'android';

const WEB_SITES: readonly MapsSiteId[] = ['google', 'waze', 'apple', 'osm'];
/** Their links open the app by themselves, or its site when it is missing.
 *  OpenStreetMap has no app there. */
const IOS_APPS: readonly MapsSiteId[] = ['apple', 'google', 'waze'];

/** What « Go there » can open, the default first */
export function mapsSites(ios: boolean): readonly MapsSiteId[] {
  return ios ? IOS_APPS : WEB_SITES;
}

/** The one in use: the user's choice when this platform has it */
export function mapsSiteInUse(ios: boolean, chosen?: MapsSiteId): MapsSiteId {
  const sites = mapsSites(ios);
  return chosen && sites.includes(chosen) ? chosen : sites[0];
}

/** The name search for a station whose point cannot be trusted; null when the point must do */
function nameQuery(s: Station): string | null {
  const country = stationCountry(s.id);
  // The demo's stations have no country, and stand for French ones
  if (country != null && country !== 'fr') return null;
  if (s.positionFromPoi || !s.brand || !s.address) return null;
  return encodeURIComponent([s.brand, s.address, s.postalCode, s.city].filter(Boolean).join(' '));
}

/**
 * @param from the user's position, ONLY when it is a fix from this visit:
 *   read by OpenStreetMap alone, and a laptop's saved position can be days old
 */
export function mapsHandoffUrl(to: MapsHandoff, s: Station, from?: GeoPoint | null): string {
  const { lat, lng } = s;
  // OSM's geocoder cannot use a name search, so it is never even built for it
  const q = to === 'osm' ? null : nameQuery(s);
  switch (to) {
    case 'android':
      // geo: anchors the search on the point; the pin carries the station's name
      return q
        ? `geo:${lat},${lng}?q=${q}`
        : `geo:${lat},${lng}?q=${lat},${lng}(${encodeURIComponent(s.name)})`;
    case 'apple':
      return q
        ? `https://maps.apple.com/?daddr=${q}&sll=${lat},${lng}&dirflg=d`
        : `https://maps.apple.com/?daddr=${lat},${lng}&dirflg=d`;
    case 'waze':
      return q
        ? `https://www.waze.com/ul?q=${q}&navigate=yes`
        : `https://www.waze.com/ul?ll=${lat}%2C${lng}&navigate=yes`;
    case 'osm':
      return from
        ? `https://www.openstreetmap.org/directions?from=${from.lat}%2C${from.lng}&to=${lat}%2C${lng}`
        : `https://www.openstreetmap.org/directions?to=${lat}%2C${lng}`;
    default:
      return `https://www.google.com/maps/dir/?api=1&destination=${q ?? `${lat},${lng}`}&travelmode=driving`;
  }
}

export interface TripHandoff {
  /** None when the trip starts where the user is: the maps app takes its own fix */
  from?: GeoPoint | null;
  to: GeoPoint;
  stops: readonly GeoPoint[];
  avoidMotorway?: boolean;
  avoidToll?: boolean;
}

/** « Start the trip », always to Google Maps: the one site that takes several stops */
export function tripHandoffUrl({ from, to, stops, avoidMotorway, avoidToll }: TripHandoff): string {
  const at = (p: GeoPoint) => `${p.lat},${p.lng}`;
  const avoid = [avoidToll && 'tolls', avoidMotorway && 'highways'].filter(Boolean).join('%2C');
  return (
    'https://www.google.com/maps/dir/?api=1' +
    (from ? `&origin=${at(from)}` : '') +
    `&destination=${at(to)}` +
    (stops.length ? `&waypoints=${encodeURIComponent(stops.map(at).join('|'))}` : '') +
    (avoid ? `&avoid=${avoid}` : '') +
    '&travelmode=driving'
  );
}
