// OpenStreetMap holds a brand as each contributor wrote it: « E.Leclerc » and
// « E. Leclerc », « AS 24 » and « AS24 ». The index keeps one spelling per
// brand, since the app compares the names of the stations letter for letter.

/** What the spellings of one brand share: neither case, accents, spaces nor punctuation */
export function brandKey(label) {
  return label
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * The same index with, for each brand, the spelling most stations have; on
 * equal counts, the first in code point order, whatever the order of the file.
 * `pois` are `[lat, lng, label index]` rows, -1 for a station without a label.
 */
export function oneSpelling({ labels, pois, ...rest }) {
  const counts = labels.map(() => 0);
  for (const [, , i] of pois) if (i >= 0) counts[i]++;
  const best = new Map();
  labels.forEach((label, i) => {
    const key = brandKey(label) || label;
    const top = best.get(key);
    if (top == null || counts[i] > counts[top] || (counts[i] === counts[top] && label < labels[top]))
      best.set(key, i);
  });
  const kept = [...best.values()].sort((a, b) => a - b);
  const position = new Map(kept.map((i, n) => [i, n]));
  const moved = labels.map((label) => position.get(best.get(brandKey(label) || label)));
  return {
    ...rest,
    labels: kept.map((i) => labels[i]),
    pois: pois.map(([lat, lng, i]) => [lat, lng, i < 0 ? i : moved[i]]),
  };
}
