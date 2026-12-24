// The way back: the two ends of a trip, exchanged.
import type { GeoPoint } from './geo';

/** One end as the route form holds it (see the store) */
export interface TripEnd {
  text: string;
  isCurrentPosition: boolean;
  /** Null while the text has not been geocoded */
  point: GeoPoint | null;
}

export interface TripEnds {
  from: TripEnd;
  to: TripEnd;
}

/**
 * « My position » changes meaning with its side. As the departure it is
 * wherever the user is, so no point goes with it; as the arrival it is the
 * place they stand at now, `here`. Without a known position there is no such
 * place, and the arrival is left to name.
 */
export function reversedTrip({ from, to }: TripEnds, here: GeoPoint | null): TripEnds {
  return {
    from: to.isCurrentPosition ? { ...to, point: null } : to,
    to: from.isCurrentPosition ? { text: '', isCurrentPosition: here != null, point: here } : from,
  };
}
