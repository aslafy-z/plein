import { describe, expect, it } from 'vitest';
import { priceMove, withSeen, type SeenPrice } from './priceMoves';

const day = (n: number, hour = 12) => new Date(2026, 11, n, hour).getTime();
/** Prices read one after the other, as [value, time] */
const seen = (...readings: [number, number][]) =>
  readings.reduce<SeenPrice[]>((points, [value, at]) => withSeen(points, value, at), []);

describe('withSeen', () => {
  it('keeps one point per change, at the last time the price was read', () => {
    expect(seen([1.7, day(1)], [1.7, day(3)], [1.68, day(4)])).toEqual([
      { milli: 1700, at: day(3) },
      { milli: 1680, at: day(4) },
    ]);
  });

  it('does not count a price read twice on one day as a change', () => {
    expect(seen([1.7, day(1, 8)], [1.7, day(1, 18)])).toEqual([{ milli: 1700, at: day(1, 18) }]);
  });

  it('drops what is older than 30 days', () => {
    expect(seen([1.8, day(1)], [1.7, day(2)], [1.6, day(32)])).toEqual([
      { milli: 1700, at: day(2) },
      { milli: 1600, at: day(32) },
    ]);
  });

  it('drops a point read by a clock that was ahead', () => {
    expect(seen([1.8, day(20)], [1.7, day(2)])).toEqual([{ milli: 1700, at: day(2) }]);
  });
});

describe('priceMove', () => {
  it('counts from the last day the former price was read', () => {
    const points = seen([1.7, day(7)], [1.7, day(9)], [1.67, day(12)]);
    expect(priceMove(points, 1.67, day(12))).toEqual({ delta: -0.03, since: day(9), days: 3 });
  });

  it('says a change of the day itself', () => {
    const points = seen([1.7, day(9, 8)], [1.72, day(9, 18)]);
    expect(priceMove(points, 1.72, day(9, 19))).toMatchObject({ delta: 0.02, days: 0 });
  });

  it('a price back to the former one is a move too', () => {
    const points = seen([1.7, day(7)], [1.75, day(8)], [1.7, day(9)]);
    expect(priceMove(points, 1.7, day(9))).toMatchObject({ delta: -0.05, since: day(8) });
  });

  it('is silent after a gap of 20 days, and speaks up to 14', () => {
    const at = (last: number) => priceMove(seen([1.7, day(1)], [1.67, day(last)]), 1.67, day(last));
    expect(at(21)).toBeNull();
    expect(at(16)).toBeNull();
    expect(at(15)).toMatchObject({ days: 14 });
  });

  it('is silent without a former price, and when both show the same cents', () => {
    expect(priceMove(undefined, 1.7, day(1))).toBeNull();
    expect(priceMove(seen([1.7, day(1)]), 1.7, day(1))).toBeNull();
    expect(priceMove(seen([1.681, day(1)], [1.683, day(2)]), 1.683, day(2))).toBeNull();
  });

  it('is silent when the price shown is not the last one read', () => {
    expect(priceMove(seen([1.7, day(1)], [1.67, day(2)]), 1.69, day(2))).toBeNull();
  });
});
