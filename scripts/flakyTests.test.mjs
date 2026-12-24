import { describe, expect, it } from 'vitest';
import { flakySummary, flakyTests } from './flakyTests.mjs';

const spec = (line, status, message) => ({
  title: `test at ${line}`,
  file: 'map.spec.ts',
  line,
  tests: [
    {
      projectName: 'mobile',
      status,
      results: [{ error: message ? { message } : undefined }, {}],
    },
  ],
});

const report = {
  suites: [
    {
      specs: [spec(10, 'expected'), spec(20, 'unexpected', 'broken')],
      suites: [{ specs: [spec(30, 'flaky', '\u001b[31mTimeout | 30 s\u001b[39m\nmore')] }],
    },
  ],
};

describe('flakyTests', () => {
  it('finds the retried ones, in nested groups too', () => {
    expect(flakyTests(report)).toEqual([
      { at: 'map.spec.ts:30', layout: 'mobile', title: 'test at 30', error: 'Timeout | 30 s' },
    ]);
  });

  it('writes one row each, and nothing without any', () => {
    expect(flakySummary(flakyTests(report))).toContain(
      '| `map.spec.ts:30` test at 30 | mobile | Timeout \\| 30 s |',
    );
    expect(flakySummary([])).toBe('');
  });
});
