// The place search remembers where it has been sent. Fuel searches repeat
// — home, work, the same trip corridor week after week — so a place picked
// once is offered back instead of being retyped and re-geocoded: the whole
// history on an empty query, the entries matching what is being typed above
// the geocoder's own answers.
//
// ONE history for the whole app: the map's search and the route's departure
// and arrival fields all read and feed it — a place the user looked up is a
// place the user looked up, whatever they did with it.
//
// Pure functions returning data: the panel turns rows into markup, and nothing
// here reaches the network or the clock.
import { nameContains, placeKey, pointPlace, samePlace } from '../data/geocodeRank';
import { findTown, withoutArticle } from '../data/townNames';
import type { GeocodeResult } from '../data/types';
import { haversineKm, type GeoPoint } from '../lib/geo';
import type { SearchedPlace } from './persist';

/** Places a field offers, about what a capped panel shows without much
    scrolling. As many are remembered of each kind, those the map can go to and
    those abroad, which it leaves out: trips abroad push no place off the map. */
export const MAX_SEARCH_HISTORY = 8;

/**
 * Remember a picked place. A place already in the history moves back to the
 * top instead of being duplicated, and the oldest entries of its kind fall
 * off the end.
 * Two towns of one name are two places (`samePlace`).
 */
export function pushSearchIn(
  prev: SearchedPlace[],
  place: GeocodeResult,
  at: number,
): SearchedPlace[] {
  const kept = { map: 0, abroad: 0 };
  return [{ ...place, at }, ...prev.filter((p) => !samePlace(p, place))].filter(
    (p) => ++kept[p.abroad ? 'abroad' : 'map'] <= MAX_SEARCH_HISTORY,
  );
}

/** Under this, two points are one place */
const SAME_PLACE_KM = 0.1;

/** The ends of a trip as its form holds them */
export interface TripEndPoints {
  fromIsCurrentPosition: boolean;
  fromPoint: GeoPoint | null;
  toPoint: GeoPoint | null;
}

/** The history offered for one end of a trip: without the place at the other
    end. A departure « wherever I am » has a point only as of the last trip,
    which the user may have left since. */
export function tripEndHistory(
  history: SearchedPlace[],
  end: 'from' | 'to',
  { fromIsCurrentPosition, fromPoint, toPoint }: TripEndPoints,
): SearchedPlace[] {
  const other = end === 'from' ? toPoint : fromIsCurrentPosition ? null : fromPoint;
  return other ? history.filter((p) => haversineKm(p.point, other) >= SAME_PLACE_KM) : history;
}

/** Whether the text is one of the names of this town, its article aside */
function isTownNamed(place: GeocodeResult, query: string): boolean {
  const asked = placeKey(query);
  if (place.kind !== 'locality' || asked === '') return false;
  if ([place.label, withoutArticle(place.label)].some((name) => placeKey(name) === asked)) return true;
  // The language only names the row, which is not read here
  const known = findTown(query, 'fr');
  return known != null && known.whole && known.covers(place);
}

/** One row of the suggestion panel, and where it comes from */
export interface SearchRow {
  place: GeocodeResult;
  /** true when the row is a place searched before, not a geocoder hit */
  fromHistory: boolean;
}

/**
 * Rows the panel shows for `query`: the history first — all of it while the
 * query is empty, the entries whose label matches once the user types — then
 * the geocoder's answers minus the places the history already offers. History
 * outranks the geocoder because a place searched before is a place searched
 * again, and it is ordered by when it was last picked rather than by the order
 * storage happens to hold.
 *
 * The places named by the text itself, whole, come before all others, a
 * remembered one first: « Lyon » is the town, not the « Gare de Lyon » of last
 * week. The geocoder's rows are ranked already and keep their order, so only
 * the first can be one, and only a town: a street or a shop can bear any name.
 * A town goes by all its names, « porto » in Spanish as « Oporto ».
 *
 * A text that is a bare position has one row, which waits for no source.
 */
export function searchRows(
  history: SearchedPlace[],
  suggestions: GeocodeResult[],
  query: string,
): SearchRow[] {
  const pasted = pointPlace(query);
  if (pasted) return [{ place: pasted, fromHistory: false }];
  const recent = [...history]
    .sort((a, b) => b.at - a.at)
    .filter((p) => nameContains(p.label, query))
    .slice(0, MAX_SEARCH_HISTORY);
  const asked = placeKey(query);
  const first = suggestions[0];
  const town = first && isTownNamed(first, query) ? first : null;
  const named = (p: GeocodeResult) =>
    asked !== '' && (placeKey(p.label) === asked || (town != null && samePlace(p, town)));
  const remembered = (place: GeocodeResult): SearchRow => ({ place, fromHistory: true });
  const found = (place: GeocodeResult): SearchRow => ({ place, fromHistory: false });
  const others = suggestions.filter((r) => !recent.some((p) => samePlace(p, r)));
  const leads = others.filter((r) => r === town);
  return [
    ...recent.filter(named).map(remembered),
    ...leads.map(found),
    ...recent.filter((p) => !named(p)).map(remembered),
    ...others.filter((r) => !leads.includes(r)).map(found),
  ];
}

/** What the keyboard's Enter does in the search field — data, the field acts */
export type EnterChoice =
  | { kind: 'pick'; place: GeocodeResult }
  /** the answer for the text on screen is still on its way: pick when it lands */
  | { kind: 'wait' }
  | { kind: 'none' };

/**
 * Enter takes the top row — but only a row that answers the text on screen.
 * The panel keeps the previous query's suggestions up through the debounce and
 * the request in flight (a list blanked on every keystroke would flicker), so
 * `suggestions` may still answer `answeredQuery`, an older text: typing
 * « Toulon » over the answer to « Tou » and pressing Enter at once must not go
 * to Toul. Stale suggestions are left out; the history rows are filtered by
 * the current text already and stay pickable. With nothing left to take while
 * a search is under way, the pick waits for its answer. So does a remembered
 * place that only contains the text: « Lyon » must not go to the « Gare de Lyon »
 * because the town has not landed yet. It is taken if the search ends without
 * a better one.
 */
export function enterChoice(
  history: SearchedPlace[],
  suggestions: GeocodeResult[],
  answeredQuery: string | null,
  query: string,
  searching: boolean,
): EnterChoice {
  const current = answeredQuery != null && answeredQuery.trim() === query.trim();
  const top = searchRows(history, current ? suggestions : [], query)[0];
  const settled = top && (!top.fromHistory || placeKey(top.place.label) === placeKey(query));
  if (searching && !settled) return { kind: 'wait' };
  return top ? { kind: 'pick', place: top.place } : { kind: 'none' };
}
