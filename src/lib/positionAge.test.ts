import { describe, expect, it } from 'vitest';
import { FIX_MAX_CACHED_MS, FIX_REFRESH_MS, fixAge, fixTime } from './positionAge';

const NOW = 1_800_000_000_000;

describe('fixTime', () => {
  it('keeps the time of a fix the device had cached', () => {
    expect(fixTime(NOW - 30_000, NOW)).toBe(NOW - 30_000);
  });

  it('reads an impossible timestamp as now', () => {
    expect(fixTime(NOW + 5_000, NOW)).toBe(NOW);
    expect(fixTime(12_345, NOW)).toBe(NOW);
    expect(fixTime(NaN, NOW)).toBe(NOW);
  });

  it('never returns a fresh answer that is already due for a refresh', () => {
    const at = fixTime(NOW - FIX_MAX_CACHED_MS, NOW);
    expect(fixAge(at, NOW)).toBeLessThan(FIX_REFRESH_MS);
  });
});

describe('fixAge', () => {
  it('treats a fix with no recorded time as old', () => {
    expect(fixAge(null, NOW)).toBe(Infinity);
  });

  it('is never negative when the clock went back', () => {
    expect(fixAge(NOW + 60_000, NOW)).toBe(0);
  });
});
