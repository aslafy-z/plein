import type { GeoPoint } from './geo';

// A point written as a map app copies it: figures, degrees, or the link that
// holds them. Null for any other text, which is then a place to look up.

const NUMBER = String.raw`[+-]?\d{1,3}(?:\.\d+)?`;
const PAIR = new RegExp(String.raw`^\(?(${NUMBER})°?(?:\s*[,;]\s*|\s+)(${NUMBER})°?\)?$`);
/** « 43,6045; 1,4440 »: a comma alone cannot part two such figures */
const COMMA_PAIR = /^\(?([+-]?\d{1,3},\d+)(?:\s*;\s*|,?\s+)([+-]?\d{1,3},\d+)\)?$/;

/** « 43°36'16.2"N », « 43.6045° N ». « O » is the west of the app's four other languages */
const DEGREES = String.raw`(\d{1,3}(?:[.,]\d+)?)°\s*(?:(\d{1,2}(?:[.,]\d+)?)['′’]\s*)?(?:(\d{1,2}(?:[.,]\d+)?)(?:["″”]|''|’’)\s*)?([NSEWO])`;
const DEGREES_PAIR = new RegExp(String.raw`^${DEGREES}(?:\s*[,;]\s*|\s*)${DEGREES}$`, 'i');

/** Directions hold each stop as « !1d<longitude>!2d<latitude> », the destination last */
const DIRECTIONS = /\/maps\/dir\//i;
const STOP = new RegExp(String.raw`!1d(${NUMBER})!2d(${NUMBER})`, 'g');
const DESTINATION = new RegExp(
  String.raw`[?&](?:destination|daddr)=(${NUMBER}),[+\s]?(${NUMBER})(?=$|[&#(])`,
);

const LINK = /(?:https?:\/\/|geo:)\S+/i;
/** Where links hold a point, the marked place before the centre of the view */
const IN_LINK = [
  new RegExp(String.raw`!3d(${NUMBER})!4d(${NUMBER})`),
  new RegExp(String.raw`[?&]mlat=(${NUMBER})&mlon=(${NUMBER})`),
  new RegExp(
    String.raw`[?&](?:q|query|ll|destination|daddr|coordinate)=(?:loc:)?(${NUMBER}),[+\s]?(${NUMBER})(?=$|[&#(])`,
  ),
  new RegExp(String.raw`^geo:(${NUMBER}),(${NUMBER})`, 'i'),
  new RegExp(String.raw`@(${NUMBER}),(${NUMBER})`),
  new RegExp(String.raw`#map=[\d.]+/(${NUMBER})/(${NUMBER})`),
];

const figure = (text: string | undefined): number => Number((text ?? '0').replace(',', '.'));

function at(lat: number, lng: number): GeoPoint | null {
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return null;
  // `|| 0`: no « -0 »
  return { lat: Number(lat.toFixed(5)) || 0, lng: Number(lng.toFixed(5)) || 0 };
}

/** « 31 12 » is no point: one of the two figures has decimals */
function decimalPair(match: RegExpExecArray | null): GeoPoint | null {
  if (!match || !/[.,]/.test(match[1] + match[2])) return null;
  return at(figure(match[1]), figure(match[2]));
}

function degreesPair(match: RegExpExecArray | null): GeoPoint | null {
  if (!match) return null;
  const read = (from: number) => {
    const [deg, min, sec, side] = match.slice(from, from + 4);
    const value = figure(deg) + figure(min) / 60 + figure(sec) / 3600;
    return { value: /[swo]/i.test(side) ? -value : value, isLat: /[ns]/i.test(side) };
  };
  const [a, b] = [read(1), read(5)];
  if (a.isLat === b.isLat) return null;
  return a.isLat ? at(a.value, b.value) : at(b.value, a.value);
}

function decoded(link: string): string {
  try {
    return decodeURIComponent(link);
  } catch {
    return link;
  }
}

export function pastedPoint(text: string): GeoPoint | null {
  const typed = text.trim().replace(/−/g, '-');
  const link = LINK.exec(typed);
  if (link) {
    const url = decoded(link[0]);
    // The centre of their map is somewhere on the road
    if (DIRECTIONS.test(url)) {
      const last = [...url.matchAll(STOP)].pop();
      return last ? at(figure(last[2]), figure(last[1])) : decimalPair(DESTINATION.exec(url));
    }
    for (const form of IN_LINK) {
      const point = decimalPair(form.exec(url));
      if (point) return point;
    }
    return null;
  }
  return decimalPair(PAIR.exec(typed) ?? COMMA_PAIR.exec(typed)) ?? degreesPair(DEGREES_PAIR.exec(typed));
}
