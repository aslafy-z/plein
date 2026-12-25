import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { brandKey, oneSpelling } from './brandLabels.mjs';

/** An index with one station per label, in this order */
const index = (...names) => {
  const labels = [...new Set(names.filter(Boolean))];
  return { labels, pois: names.map((name, n) => [n, n, name ? labels.indexOf(name) : -1]) };
};
const names = ({ labels, pois }) => pois.map(([, , i]) => labels[i] ?? null);

describe('oneSpelling', () => {
  it('gives every station the spelling most stations of its brand have', () => {
    const out = oneSpelling(index('E. Leclerc', 'E.Leclerc', 'AS24', 'E.Leclerc', 'AS 24', 'AS 24'));
    expect(names(out)).toEqual(['E.Leclerc', 'E.Leclerc', 'AS 24', 'E.Leclerc', 'AS 24', 'AS 24']);
    expect(out.labels).toHaveLength(2);
  });

  it('takes the same one of two equals, whatever the order of the file', () => {
    expect(oneSpelling(index('Ola', 'OLA')).labels).toEqual(['OLA']);
    expect(oneSpelling(index('OLA', 'Ola')).labels).toEqual(['OLA']);
  });

  it('keeps brands apart, positions, links and stations without a label', () => {
    const before = { ...index('Total', null, 'Total Access'), links: [[1, 2]] };
    expect(oneSpelling(before)).toEqual(before);
  });
});

describe('public/brands-fr.json', () => {
  const file = JSON.parse(readFileSync(new URL('../public/brands-fr.json', import.meta.url), 'utf8'));

  it('has one spelling per brand, and a label for each station that names one', () => {
    const keys = file.labels.map((label) => brandKey(label) || label);
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
    expect(file.pois.every(([, , i]) => i === -1 || file.labels[i])).toBe(true);
  });
});
