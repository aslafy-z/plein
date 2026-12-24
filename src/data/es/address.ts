import { writeLabel, type LabelWords } from '../../lib/text';

/** The words of Spain and Portugal, in all their languages */
const WORDS: LabelWords = {
  small: /^(de|del|dels|al|a|i|y|e|do|da|dos|das|em|en|d)$/i,
  articles: /^(la|las|los|el|els|les|l)$/i,
  capitals: /^(bp|cc|pk|[ivx]{2,})$/i,
  always: /^km\d*$/i,
  roads: /^(en|em|er|ex|ic|ip)$/i,
};

/**
 * A Spanish or Portuguese label as it is printed on a sign: « AVENIDA PIO XII,
 * S/N » → « Avenida Pio XII, s/n ». One with small letters, its « km » aside,
 * was typed with care and stays as it is.
 */
export function iberianLabel(raw: string): string {
  const typed = raw.replace(/km/g, '');
  if (typed !== typed.toUpperCase()) return raw;
  return writeLabel(raw, WORDS).replace(/(^|[^\p{L}\p{N}])S\/N(?![\p{L}\p{N}])/gu, '$1s/n');
}
