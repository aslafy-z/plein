// Label helpers shared by the station providers (French, Spanish, Andorran and
// the OSM brand enrichment all normalize the same kind of raw label).

/** "ESTACIÓN DE SERVICIO" → "Estación De Servicio" (separators kept verbatim) */
export function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(/([ \-']+)/)
    .map((part) => (/^[ \-']+$/.test(part) ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join('');
}

export interface LabelWords {
  /** Written small, unless they begin the label or one of its parts */
  small: RegExp;
  /** Written small only after a small word: « de la Paz », « Hospital La Paz » */
  articles?: RegExp;
  /** Written in capitals: initials, numerals */
  capitals: RegExp;
  /** Always written small: « 12bis », « km » */
  always?: RegExp;
  /** Codes of roads, in capitals before a number: « EN 125 » */
  roads?: RegExp;
}

/** Where a label starts, or starts again: « Porto - São Dinis », « Pozo (El) » */
const PART_START = /(?:^|[([]|, ?| [-–] )$/;

/**
 * A label typed in capitals, as it is printed on a sign: « 80 ROUTE D'ESPAGNE »
 * → « 80 Route d'Espagne ». The caller knows whether it is in capitals.
 */
export function writeLabel(shouted: string, words: LabelWords): string {
  let started = false;
  let afterSmall = false;
  return shouted.replace(/[\p{L}\p{N}]+/gu, (word, at: number, all: string) => {
    if (words.always?.test(word)) return word.toLowerCase();
    if (/\d/.test(word)) return word;
    const after = all.slice(at + word.length);
    const road = /^-\d/.test(after) ? word.length <= 3 : /^ \d/.test(after) && words.roads?.test(word);
    // « D 902 » is a road, « 12 B » a door, « Badajoz a Valencia » a word
    const isWord = /^['’]/.test(after) || (/^[aeioy]$/i.test(word) && words.small.test(word) && /^ \p{L}/u.test(after));
    const letter = word.length === 1 && !isWord;
    const first = !started || PART_START.test(all.slice(0, at));
    const small = words.small.test(word) || (afterSmall && !!words.articles?.test(word));
    started = true;
    afterSmall = small;
    if (road || letter || words.capitals.test(word)) return word;
    return !first && small
      ? word.toLowerCase()
      : word.charAt(0) + word.slice(1).toLowerCase();
  });
}

/** Short avatar initials for a brand or display name: "Station U" → "SU" */
export function initialsOf(label: string): string {
  const words = label.split(/[\s·-]+/).filter((w) => w.length > 1 || /\d/.test(w));
  if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
  return label.slice(0, 2).toUpperCase();
}

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/**
 * Escapes text for interpolation into an HTML string (element content or a
 * quoted attribute) — the Leaflet divIcon markup is built by hand, so any
 * upstream free text that reaches it goes through here first.
 */
export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

/**
 * The initials as a pin bubble may print them: two characters at most, HTML
 * escaped. The providers already cut to two, but a station rehydrated from
 * the cache or a favorite snapshot never went through them — the bound is
 * enforced at the sink. Cut by code point so a surrogate pair is never halved.
 */
export function pinInitialsHtml(init: string | undefined): string {
  return escapeHtml(Array.from(init ?? '').slice(0, 2).join(''));
}
