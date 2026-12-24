const SMALL = /^(de|du|des|d|la|le|les|l|et|au|aux|en|sur|bis|ter|quater)$/i;
/** Roads, zones and shopping centres go by their initials, and kings by numerals */
const INITIALS = /^(rn|rd|cd|rp|za|zac|zae|zi|zc|zup|cc|bp|pk|sncf|[ivx]{2,})$/i;
/** « 1ERE », « 12BIS »: a number that goes on in letters, where « A10 » is a name */
const NUMBER = /^\d+(er|ere|e|eme|bis|ter|quater)$/i;

/**
 * An address or a town as it is printed on a sign. About four in ten come in capitals,
 * without their apostrophes: « 80 ROUTE D ESPAGNE » → « 80 Route d'Espagne ».
 * One with any small letter was typed with care and stays as it is.
 */
export function frenchAddress(raw: string): string {
  if (raw !== raw.toUpperCase()) return raw;
  let started = false;
  return raw
    // Not \b: it takes the L of « NOËL » for a word of its own
    .replace(/(^|[^\p{L}\p{N}])([DL]) (?=[AEIOUYHÀÂÉÈÊËÎÏÔÛ][A-ZÀ-Ý])/gu, "$1$2'")
    .replace(/[\p{L}\p{N}]+/gu, (word, at: number, all: string) => {
      if (NUMBER.test(word)) return word.toLowerCase();
      if (/\d/.test(word)) return word;
      const elided = all[at + word.length] === "'" || all[at + word.length] === '’';
      // « D 902 » is a road, « 12 B » a door
      if ((word.length === 1 && !elided) || INITIALS.test(word)) {
        started = true;
        return word;
      }
      const first = !started && !/^(bis|ter|quater)$/i.test(word);
      if (first) started = true;
      return !first && SMALL.test(word)
        ? word.toLowerCase()
        : word.charAt(0) + word.slice(1).toLowerCase();
    });
}
