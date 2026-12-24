import type { Station } from '../data/types';

/** Between what a station is and where, in the names the sources are given */
const SEP = ' · ';

const WAYS: [RegExp, string][] = [
  [/^(boulevard|boul|bld|bd)\.?(?= )/i, 'Bd'],
  [/^(avenue|avenida|avinguda|avda|ave|av)\.?(?= )/i, 'Av.'],
  [/^(route|rte)\.?(?= )/i, 'Rte'],
];
const SMALL = /^(de|du|des|d|la|le|les|l|et|à|au|aux|del|dels|el|els|los|las|y|i|do|da|dos|das|e)$/i;

/** Small letters that are right as they are typed */
const LEFT_SMALL = /^(en|em|a|km\d*\.?|s\/n)$/;

type Typed = 'capitals' | 'small' | 'mixed';

/** One word of an address: sources write them in capitals, in lower case, or right */
function wordCase(word: string, first: boolean, typed: Typed): string {
  if (!first && (LEFT_SMALL.test(word) || (typed === 'mixed' && /^(I|\p{Ll}.*)$/u.test(word)))) return word;
  if (!first && SMALL.test(word)) return word.toLowerCase();
  // « RD 902 », « CC »: initials, not a word
  const initials = /^[^aeiouyàâéèêëîïôûù]{2,3}$/i.test(word);
  const rest = typed === 'capitals' && !initials ? word.slice(1).toLowerCase() : word.slice(1);
  return word.charAt(0).toUpperCase() + rest;
}

/** « 55 BOULEVARD DE SUISSE » → { number: '55', street: 'Bd de Suisse' } */
export function streetOf(address: string): { number: string; street: string } {
  const [, number = '', way] = /^(\d+(?: ?(?:bis|ter|quater|[a-d])\b)?)?[ ,]*(.*)$/i.exec(
    address.split(/ - |, (?=\D)/)[0].trim(),
  )!;
  const typed: Typed = way === way.toUpperCase() ? 'capitals' : way === way.toLowerCase() ? 'small' : 'mixed';
  let short = way;
  for (const [long, abbr] of WAYS) short = short.replace(long, abbr);
  const street = short
    .split(/([ '’-]+)/)
    .map((part, i) => (i % 2 ? part : wordCase(part, i === 0, typed)))
    .join('');
  return { number, street };
}

/** Two spellings of a place, one key: sources mix accents, hyphens and capitals */
export const placeKey = (place: string) =>
  place
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/gi, ' ')
    .toLowerCase();

/**
 * What tells apart the stations of a zone that share a name: « Esso ·
 * Toulouse » six times over becomes « Esso · Av. de Fronton ». The number
 * joins in when two of them are on the same street. Only the names to replace
 * are returned, by station id; a source without addresses gives none.
 */
export function distinctNames(
  stations: Pick<Station, 'id' | 'name' | 'address' | 'city'>[],
): Map<string, string> {
  const byName = new Map<string, typeof stations>();
  for (const s of new Map(stations.map((s) => [s.id, s])).values()) {
    byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
  }
  const names = new Map<string, string>();
  for (const [name, same] of byName) {
    if (same.length < 2) continue;
    const places = same.map((s) => ({ s, ...streetOf(s.address) }));
    for (const { s, number, street } of places) {
      if (!street) continue;
      const town = SEP + s.city;
      const inTown = s.city && placeKey(name).endsWith(placeKey(town));
      const what = inTown ? name.slice(0, -town.length) : name;
      const shared = places.filter((p) => placeKey(p.street) === placeKey(street)).length > 1;
      names.set(s.id, what + SEP + (shared && number ? `${number} ${street}` : street));
    }
  }
  return names;
}
