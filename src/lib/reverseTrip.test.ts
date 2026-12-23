import { describe, expect, it } from 'vitest';
import { reversedTrip, type TripEnd } from './reverseTrip';

const HERE = { lat: 43.6, lng: 1.44 };
const EARLIER = { lat: 43.1, lng: 1.6 };
const albi: TripEnd = { text: 'Albi', isCurrentPosition: false, point: { lat: 43.93, lng: 2.15 } };
const typed: TripEnd = { text: 'Bordeaux', isCurrentPosition: false, point: null };
const me = (point: TripEnd['point']): TripEnd => ({ text: '', isCurrentPosition: true, point });

describe('reversedTrip', () => {
  it('exchanges two places, geocoded or not', () => {
    expect(reversedTrip({ from: albi, to: typed }, HERE)).toEqual({ from: typed, to: albi });
  });

  it('arrives where the user stands now, not where the last trip started', () => {
    expect(reversedTrip({ from: me(EARLIER), to: albi }, HERE)).toEqual({ from: albi, to: me(HERE) });
  });

  it('departs from wherever the user is, not from the arrival once picked', () => {
    expect(reversedTrip({ from: albi, to: me(EARLIER) }, HERE)).toEqual({ from: me(null), to: albi });
  });

  it('leaves the arrival empty without a known position', () => {
    const { from, to } = reversedTrip({ from: me(null), to: albi }, null);
    expect(from).toEqual(albi);
    expect(to).toEqual({ text: '', isCurrentPosition: false, point: null });
  });
});
