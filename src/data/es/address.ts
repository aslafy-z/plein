import { writeLabel, type LabelWords } from '../../lib/text';

/** The words of Spain and Portugal, in all their languages */
const WORDS: LabelWords = {
  small: /^(de|del|dels|al|a|i|y|e|do|da|dos|das|em|en|d)$/i,
  articles: /^(la|las|los|el|els|les|l)$/i,
  capitals: /^(bp|cc|pk|[ivx]{2,})$/i,
  always: /^km\d*$/i,
  roads: /^(en|em|er|ex|ic|ip)$/i,
};

/** In a brand, a word without a vowel is made of initials, where an address
    has « Dr. Fleming » */
const BRAND_WORDS: LabelWords = {
  ...WORDS,
  capitals: /^(bp|cc|pk|[ivx]{2,}|[b-df-hj-np-tv-xz]{2,4})$/i,
  roads: /^as$/i,
};

/** « S.L. », « , SL », « S. L. », « S.A.U. », « S. COOP. » at the end of a name */
const COMPANY_FORM =
  /(?:\s*,\s*|\s+)S\.?\s?(?:[LA]\.?\s?[LU]?|C\.?\s?C?\.?\s?[LAGJ]|COOP)\.?$/i;

/** One with small letters, its « km » aside, was typed with care */
function isShouted(raw: string): boolean {
  const typed = raw.replace(/km/g, '');
  return typed === typed.toUpperCase();
}

/**
 * A Spanish or Portuguese label as it is printed on a sign: « AVENIDA PIO XII,
 * S/N » → « Avenida Pio XII, s/n ». One typed with care stays as it is.
 */
export function iberianLabel(raw: string): string {
  if (!isShouted(raw)) return raw;
  return writeLabel(raw, WORDS).replace(/(^|[^\p{L}\p{N}])S\/N(?![\p{L}\p{N}])/gu, '$1s/n');
}

/** The name a Spanish station goes by: « HVR ENERGY, S.L. » → « HVR Energy » */
export function spanishBrand(raw: string): string {
  const name = raw.replace(COMPANY_FORM, '') || raw;
  return isShouted(name) ? writeLabel(name, BRAND_WORDS) : name;
}
