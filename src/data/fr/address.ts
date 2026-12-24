import { writeLabel, type LabelWords } from '../../lib/text';

const WORDS: LabelWords = {
  small: /^(de|du|des|d|la|le|les|l|et|au|aux|en|sur)$/i,
  // Roads, zones and shopping centres go by their initials, and kings by numerals
  capitals: /^(rn|rd|cd|rp|za|zac|zae|zi|zc|zup|cc|bp|pk|sncf|[ivx]{2,})$/i,
  // « 1ERE », « 12BIS »: a number that goes on in letters, where « A10 » is a name
  always: /^(\d+(er|ere|e|eme|bis|ter|quater)|bis|ter|quater)$/i,
};

/**
 * An address or a town as it is printed on a sign. About four in ten come in capitals,
 * without their apostrophes: « 80 ROUTE D ESPAGNE » → « 80 Route d'Espagne ».
 * One with any small letter was typed with care and stays as it is.
 */
export function frenchAddress(raw: string): string {
  if (raw !== raw.toUpperCase()) return raw;
  // Not \b: it takes the L of « NOËL » for a word of its own
  const elided = raw.replace(
    /(^|[^\p{L}\p{N}])([DL]) (?=[AEIOUYHÀÂÉÈÊËÎÏÔÛ][A-ZÀ-Ý])/gu,
    "$1$2'",
  );
  return writeLabel(elided, WORDS);
}
