import { describe, expect, it } from 'vitest';
import { missedByWorker } from './offlineAssets';

const ORIGIN = 'https://plein.test';
const loaded = (path: string, workerStart = 0) => ({ name: ORIGIN + path, workerStart });

describe('missedByWorker', () => {
  it('picks the files the worker keeps and did not see', () => {
    for (const path of ['/assets/maplibre-gl-abc.js', '/brand-icons/total.webp', '/fonts/archivo.woff2'])
      expect(missedByWorker(loaded(path), ORIGIN)).toBe(true);
  });

  it('leaves out what went through the worker', () => {
    expect(missedByWorker(loaded('/assets/maplibre-gl-abc.js', 12.5), ORIGIN)).toBe(false);
  });

  it('leaves out prices and every other address', () => {
    expect(missedByWorker(loaded('/version.json'), ORIGIN)).toBe(false);
    expect(missedByWorker({ name: 'https://other.test/assets/a.js', workerStart: 0 }, ORIGIN)).toBe(false);
  });
});
