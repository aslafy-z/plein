// Ranking shared by every geocoder: a suggestion list is ordered by what the
// result denotes, not by the order the upstream service happened to return.
// Typing « Bayonne » must offer the town before « rue de Bayonne », because
// this app answers « where are the cheap stations around X » — X is a place
// you drive to, and a locality is the useful centre for a search circle.
//
// What a result denotes only breaks ties, though: how much of the QUERY a
// result answers comes first (`queryCoverage`). The kind order alone put any
// point of interest and any street above every house number, so a full
// address typed in « Automatic » came after another country's shops and
// streets sharing one word with it.
import { haversineKm } from '../lib/geo';
import { pastedPoint } from '../lib/pastedPoint';
import type { GeocodeResult, PlaceKind } from './types';

/**
 * Most useful first. A hamlet comes after every town: the BAN knows a dozen
 * places named Saint-Étienne, and one of them is a city. A point of interest
 * sits between the places and the streets: « Bayonne » still offers the town
 * first, and « Gare de Bayonne » is a destination in its own right, where
 * « Rue de la Gare » rarely is. `other` catches anything a source can't
 * classify.
 */
export const PLACE_KIND_ORDER: readonly PlaceKind[] = [
  'locality',
  'hamlet',
  'poi',
  'street',
  'address',
  'other',
];

const CENTRE = /^(.*[\p{L}\p{N}]{3})[\s,-]+(?:centre(?:[\s-]ville)?|centro)\s*$/iu;
/** After one of these it is part of the name: « rue du centre » */
const NAMES_ITS_CENTRE = /(?:^|[\s'’])(?:du|de|le|au|del|el|al|do|o|no|the)$/i;

/**
 * The text without the « centre » said after a town: the point of a town is its
 * centre already, and no source has that word in the name of one, so it answers
 * with an office or a car park that has.
 */
export function withoutCentre(query: string): string {
  const town = CENTRE.exec(query)?.[1];
  return town && !NAMES_ITS_CENTRE.test(town) ? town.trim() : query;
}

/** The text with « CDG » written out, as the sources write the airport */
export function withoutShorthand(text: string): string {
  return text.replace(/[\p{L}\p{N}]+/gu, (word) => (/^cdg$/i.test(word) ? 'Charles de Gaulle' : word));
}

/** Lowercase, accents folded, split on anything that is not a letter or digit */
function words(text: string): string[] {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** « St Malo » and « Ste Maxime » are how people type, and how some streets are spelled */
const ABBREVIATIONS: ReadonlyMap<string, string> = new Map([
  ['st', 'saint'],
  ['ste', 'sainte'],
]);

const spellOut = (word: string): string => ABBREVIATIONS.get(word) ?? word;

/** One spelling for a name: case, accents, hyphens and « St » aside */
export function placeKey(name: string): string {
  return words(name).map(spellOut).join(' ');
}

/**
 * What the text typed may stand for, as `placeKey` spells it. The last word is
 * still being typed: « st » alone is the start of « Strasbourg » as much as it
 * is « Saint ».
 */
function typedKeys(typed: string): string[] {
  const asked = words(typed);
  const last = asked.pop() ?? '';
  const start = asked.map(spellOut);
  return [last, spellOut(last)].map((word) => [...start, word].join(' '));
}

/** Whether `name` contains the text typed; no text is in every name */
export function nameContains(name: string, typed: string): boolean {
  const key = placeKey(name);
  return typedKeys(typed).some((text) => key.includes(text));
}

const hasEnye = (text: string): boolean => /ñ/i.test(text.normalize('NFC'));

/** Accents are optional, but a typed « ñ » asks for one: « iruñ » is the start of Iruña, not Irun */
export const allowsEnye = (name: string, typed: string): boolean => !hasEnye(typed) || hasEnye(name);

/** Whether `text` is the name itself, whole */
export function isName(name: string, text: string): boolean {
  return placeKey(name) === placeKey(text) && allowsEnye(name, text);
}

/** Whether `name` begins with the text typed */
export function nameBegins(name: string, typed: string): boolean {
  const key = placeKey(name);
  return typedKeys(typed).some((text) => key.startsWith(text));
}

/**
 * Share of the query's words a result says, 0 to 1 — in its label or in the
 * line under it, since sources split a place differently (« Bayonne 64 » is a
 * label and a context for the BAN). The last word is still being typed, so it
 * matches as a prefix; the others must be whole words, or « paste » would
 * credit every « Pasteur ». « St » and « Ste » count as « Saint » and « Sainte »,
 * except that the word being typed is also read as it stands (« st » may
 * become « Strasbourg »). The postcode counts too, although no row shows it:
 * « 31000 » is how some people name Toulouse.
 *
 * This is deliberately not a similarity score. The sources have already done
 * the fuzzy matching — a typo that matches no word leaves every result at 0
 * and the list in the order it had. It only tells apart, across services
 * whose own scores cannot be compared, the result that answers the whole
 * query from the one that shares a word with it.
 */
export function queryCoverage(query: string, result: GeocodeResult): number {
  const asked = words(withoutShorthand(query));
  if (asked.length === 0) return 0;
  const said = words(
    withoutShorthand(`${result.label} ${result.sublabel} ${result.postcode ?? ''}`),
  ).map(spellOut);
  const whole = new Set(said);
  let matched = 0;
  asked.forEach((word, i) => {
    const full = spellOut(word);
    const typing = i === asked.length - 1;
    if (whole.has(full) || (typing && said.some((w) => w.startsWith(word) || w.startsWith(full)))) {
      matched++;
    }
  });
  return matched / asked.length;
}

/** How closely a town's name follows the text typed: the text itself, a name
    beginning with it, one that only says it, or none of these */
function nameLevel(town: GeocodeResult, query: string): number {
  if (placeKey(town.label) === placeKey(query)) return 3;
  if (nameBegins(town.label, query)) return 2;
  return queryCoverage(query, town) === 1 ? 1 : 0;
}

/**
 * Put the towns of the countries without prices into a ranked list: each comes
 * after the towns that answer the text as well as it does, so before the
 * streets. One known by another name than the text (« München » is « Munich »
 * in French) comes after every result that says the whole text.
 */
export function placeAbroad(
  results: GeocodeResult[],
  abroad: readonly GeocodeResult[],
  query: string,
): GeocodeResult[] {
  const out = [...results];
  let from = 0;
  for (const town of abroad) {
    const level = nameLevel(town, query);
    out.forEach((r, i) => {
      const before = level
        ? r.kind === 'locality' && nameLevel(r, query) >= level
        : queryCoverage(query, r) === 1;
      if (before) from = Math.max(from, i + 1);
    });
    out.splice(from++, 0, town);
  }
  return out;
}

/** The place of a text that is a bare position, null for any other text */
export function pointPlace(text: string): GeocodeResult | null {
  const point = pastedPoint(text);
  if (!point) return null;
  const label = `${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`;
  return { label, sublabel: '', point, kind: 'point' };
}

/** « 12 », « 12bis », « 12 b » at the start of an address */
const HOUSE_NUMBER = /^\d{1,4}\p{L}*(?: (?:bis|ter|quater|[a-d]))?(?: |$)/u;

/**
 * Whether a label says the words typed in their order, the house number aside:
 * null when it does not say them all. The last one is still being typed.
 */
function saysInOrder(label: string, query: string): boolean | null {
  const asked = words(words(query).join(' ').replace(HOUSE_NUMBER, ''));
  const said = words(label).map(spellOut);
  const last = asked.length - 1;
  const says = (word: string, i: number, from = 0) =>
    said.findIndex(
      (w, at) => at >= from && (w === spellOut(word) || (i === last && w.startsWith(word))),
    );
  if (asked.length === 0 || asked.some((word, i) => says(word, i) < 0)) return null;
  let from = 0;
  return asked.every((word, i) => (from = says(word, i, from) + 1) > 0);
}

/**
 * Put the streets that say the words in the order typed before the ones that
 * say them in another: « 12 rue de metz toulouse » is Rue de Metz in Toulouse,
 * even without a number 12 there, before 12 Rue de Toulouse in Metz. Every
 * other result keeps its rank.
 */
function streetsAsTyped(results: GeocodeResult[], query: string): GeocodeResult[] {
  const asTyped: GeocodeResult[] = [];
  const turned: GeocodeResult[] = [];
  for (const r of results) {
    if (r.kind !== 'street' && r.kind !== 'address') continue;
    const inOrder = saysInOrder(r.label, query);
    if (inOrder !== null) (inOrder ? asTyped : turned).push(r);
  }
  if (!asTyped.length || !turned.length) return results;
  const moved = new Set([...asTyped, ...turned]);
  const next = moved.values();
  return results.map((r) => (moved.has(r) ? next.next().value! : r));
}

/** Two same-label results closer than this are one place told by two sources */
const SAME_PLACE_KM = 1;

/**
 * Whether `b` is the place `a` already offers. A label alone does not say so:
 * the BAN labels a municipality with its bare name, and « Valence » is three
 * towns (Drôme, Tarn-et-Garonne, Charente) told apart by their context only.
 * Same label and same line under it is a row the user could not tell from the
 * first; same label at the same spot is one place two sources describe in
 * their own words. The history of searched places follows the same rule.
 */
export function samePlace(a: GeocodeResult, b: GeocodeResult): boolean {
  // `placeKey` drops the minus sign
  if (a.kind === 'point' || b.kind === 'point') return a.label === b.label;
  if (placeKey(a.label) !== placeKey(b.label)) return false;
  if (a.sublabel === b.sublabel && a.country === b.country && a.abroad === b.abroad) return true;
  return haversineKm(a.point, b.point) <= SAME_PLACE_KM;
}

/**
 * Merge several geocoders' lists into one suggestion list: all towns first,
 * then hamlets, points of interest, streets and house numbers, and inside one
 * kind the sources are interleaved in the order given so every country stays
 * visible near the top. Each source's own relevance order is preserved within
 * its kind, and a place already emitted is skipped (the sources overlap near
 * the borders, and CartoCiudad lists a town twice as poblacion + Municipio) —
 * a place, not a label: homonymous towns each keep their row (see
 * `samePlace`).
 *
 * With the `query` the lists answer, that order only settles the results
 * saying the same share of it: the ones saying more of its words come first
 * (`queryCoverage`), then the streets are put in the order of the words
 * (`streetsAsTyped`).
 *
 * The first `lead` lists are the home ones — the country the map is looking
 * at. Inside one kind their results come whole, before the others interleave:
 * a priority among equals, which never lifts a street above a town nor a
 * partial match above the result that says the whole query.
 */
export function mergeByKind(
  lists: GeocodeResult[][],
  query?: string,
  lead = 0,
): GeocodeResult[] {
  const out: GeocodeResult[] = [];
  const seen = new Map<string, GeocodeResult[]>();
  const emit = (r: GeocodeResult | undefined) => {
    if (!r) return;
    const key = placeKey(r.label);
    const twins = seen.get(key);
    if (twins?.some((kept) => samePlace(kept, r))) return;
    if (twins) twins.push(r);
    else seen.set(key, [r]);
    out.push(r);
  };
  for (const kind of PLACE_KIND_ORDER) {
    const tier = lists.map((list) => list.filter((r) => r.kind === kind));
    for (const list of tier.slice(0, lead)) list.forEach(emit);
    const rest = tier.slice(lead);
    const depth = Math.max(0, ...rest.map((list) => list.length));
    for (let i = 0; i < depth; i++) {
      for (const list of rest) emit(list[i]);
    }
  }
  if (!query) return out;
  // Array.prototype.sort is stable: equal coverage keeps the order built above
  const coverage = new Map(out.map((r) => [r, queryCoverage(query, r)]));
  out.sort((a, b) => coverage.get(b)! - coverage.get(a)!);
  return streetsAsTyped(out, query);
}

/**
 * Single-source flavour of `mergeByKind`: reorder and deduplicate one list. At
 * equal coverage and kind, a name with the last word typed in full comes before
 * one that only begins with it: « touquet » is Le Touquet-Paris-Plage before
 * Touquettes.
 */
export function rankByKind(results: GeocodeResult[], query?: string): GeocodeResult[] {
  const last = spellOut(words(query ?? '').pop() ?? '');
  const inFull = (r: GeocodeResult) => words(r.label).map(spellOut).includes(last);
  return mergeByKind([[...results.filter(inFull), ...results.filter((r) => !inFull(r))]], query);
}
