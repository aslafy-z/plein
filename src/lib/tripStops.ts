// The stops added by hand belong to one trip: they hold as long as its two ends
// do, whatever becomes of the road, the page or the form in between.
import type { GeoPoint } from './geo';
import type { TripEnd, TripEnds } from './reverseTrip';

/** To about 10 m, from the five decimals of an address: a point reads the same
    before and after it went through one */
const round = (n: number) => Number(n.toFixed(5)).toFixed(4);
const point = (p: GeoPoint) => `${round(p.lat)},${round(p.lng)}`;
const end = (e: TripEnd) => (e.point ? point(e.point) : e.text.trim());

/** What tells one trip from another. A departure « wherever I am » is the same
    one wherever that is; a name not looked up yet stands for itself. */
export function tripEndsKey({ from, to }: TripEnds): string {
  return `${from.isCurrentPosition ? 'position' : end(from)} → ${end(to)}`;
}
