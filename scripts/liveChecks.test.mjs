import { describe, expect, it, vi } from 'vitest';
import { corsProblem, failures, lastHeader, markdownReport, runSection } from './liveChecks.mjs';

const ORIGIN = 'https://plein.example';

describe('corsProblem', () => {
  it('accepts the wildcard and the very origin', () => {
    expect(corsProblem('*', ORIGIN)).toBeNull();
    expect(corsProblem(ORIGIN, ORIGIN)).toBeNull();
  });

  it('names what a browser would refuse', () => {
    expect(corsProblem(null, ORIGIN)).toBe('no Access-Control-Allow-Origin');
    expect(corsProblem('https://other.example', ORIGIN)).toContain('https://other.example');
  });
});

describe('lastHeader', () => {
  it('reads the final answer, not the redirect or the proxy before it', () => {
    const dump =
      'HTTP/1.1 200 Connection established\r\n\r\n' +
      'HTTP/2 301\r\naccess-control-allow-origin: https://old.example\r\n\r\n' +
      'HTTP/2 200\r\nAccess-Control-Allow-Origin: *\r\n\r\n';
    expect(lastHeader(dump, 'access-control-allow-origin')).toBe('*');
    expect(lastHeader(dump, 'etag')).toBeNull();
  });
});

describe('runSection', () => {
  it('turns a throw into a failure of that section', async () => {
    const section = await runSection('Spain', async (ok) => {
      ok('first', true);
      throw new Error('es HTTP 503');
    });
    expect(section.checks.map((c) => [c.name, c.pass, c.detail])).toEqual([
      ['first', true, ''],
      ['answers', false, 'es HTTP 503'],
    ]);
  });

  it('gives a second attempt, whose result is the one kept', async () => {
    const body = vi
      .fn()
      .mockRejectedValueOnce(new Error('timeout'))
      .mockImplementationOnce(async (ok) => ok('stations', true));
    const section = await runSection('France', body);
    expect(section).toMatchObject({ attempts: 2, checks: [{ name: 'stations', pass: true }] });
    expect(failures([section])).toEqual([]);
  });

  it('counts no failure beside a source that refuses this machine', async () => {
    const body = vi.fn(async (ok) => {
      ok('distance', true);
      throw new Error('timed out');
    });
    const section = await runSection('Spain', body, { takeRefusal: () => 'es.example is silent' });
    expect(section.checks.map((c) => c.name)).toEqual(['distance']);
    expect(failures([section])).toEqual([]);
    expect(body).toHaveBeenCalledTimes(1);
    expect(markdownReport([section])).toContain('1/1, the rest not checked (es.example is silent)');
  });

  it('asks once when all is well', async () => {
    const body = vi.fn(async (ok) => ok('stations', true));
    expect((await runSection('France', body)).attempts).toBe(1);
    expect(body).toHaveBeenCalledTimes(1);
  });
});

describe('markdownReport', () => {
  it('lists the failures and scores every section', () => {
    const report = markdownReport([
      { name: 'France', attempts: 1, checks: [{ name: 'stations', pass: true, detail: '' }] },
      { name: 'Spain', attempts: 2, checks: [{ name: 'answers', pass: false, detail: 'a | b\nc' }] },
    ]);
    expect(report).toContain('| Spain | answers | a \\| b c |');
    expect(report).toContain('- France: 1/1');
    expect(report).toContain('- Spain: 0/1');
  });
});
