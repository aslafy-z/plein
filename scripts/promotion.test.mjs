import { describe, expect, it } from 'vitest';
import { liveProblem, testsProblem } from './promotion.mjs';

const run = (over) => ({
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  createdAt: '2026-12-23T10:00:00Z',
  url: 'https://example.test/run',
  ...over,
});

describe('testsProblem', () => {
  it('lets a commit through once its tests passed on main', () => {
    expect(testsProblem([run()])).toBeNull();
  });

  it('refuses anything short of a success', () => {
    expect(testsProblem([])).toContain('never ran');
    expect(testsProblem([run({ event: 'pull_request' })])).toContain('never ran');
    expect(testsProblem([run({ status: 'in_progress', conclusion: '' })])).toContain('not finished');
    expect(testsProblem([run({ status: 'queued', conclusion: '' })])).toContain('not finished');
    expect(testsProblem([run({ conclusion: 'cancelled' })])).toContain('cancelled');
    expect(testsProblem([run({ conclusion: 'failure' })])).toContain('failed (failure)');
    expect(testsProblem([run({ conclusion: 'timed_out' })])).toContain('failed (timed_out)');
  });

  it('goes by the latest run', () => {
    const later = run({ conclusion: 'failure', createdAt: '2026-12-23T11:00:00Z' });
    expect(testsProblem([run(), later])).toContain('failed');
    expect(testsProblem([later, run()])).toContain('failed');
  });
});

describe('liveProblem', () => {
  const sha = 'ef78a13c0ffee';
  const page = '<div id="root"></div>';

  it('accepts the promoted commit', () => {
    expect(liveProblem(sha, 'ef78a13', page)).toBeNull();
    expect(liveProblem(sha, 'ef78a13+my02uwwe', page)).toBeNull();
  });

  it('names another version, no version, and an empty page', () => {
    expect(liveProblem(sha, '32fd6bc', page)).toContain('32fd6bc');
    expect(liveProblem(sha, undefined, page)).toContain('unknown');
    expect(liveProblem(sha, 'ef78a13', '<html></html>')).toContain('no app');
  });
});
