import { describe, expect, it } from 'vitest';
import { tilesFailed } from './basemapVerdict';

describe('tilesFailed', () => {
  it('waits for the tiles held when the missing ones fail first', () => {
    expect(tilesFailed({ loaded: 0, errored: 1, pending: true })).toBe(false);
    expect(tilesFailed({ loaded: 0, errored: 2, pending: true })).toBe(false);
    // The third comes from the cache
    expect(tilesFailed({ loaded: 1, errored: 2, pending: false })).toBe(false);
  });

  it('gives up once every tile has answered and none is drawn', () => {
    expect(tilesFailed({ loaded: 0, errored: 4, pending: false })).toBe(true);
  });

  it('does not judge the server on one tile', () => {
    expect(tilesFailed({ loaded: 0, errored: 1, pending: false })).toBe(false);
  });
});
