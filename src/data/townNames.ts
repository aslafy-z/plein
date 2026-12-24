// Towns that change name with the language: « Saragosse » is Zaragoza and
// « Perpinyà » is Perpignan. Each country's geocoder knows its own towns by
// their own names, and answers a foreign one with whatever sounds like it.
//
// Points: the BAN for France, Photon (OpenStreetMap) for the other countries.
import { haversineKm } from '../lib/geo';
import type { Locale } from '../paraglide/runtime.js';
import { allowsEnye, isName, nameBegins, placeKey } from './geocodeRank';
import type { GeocodeCountry, GeocodeResult } from './types';

interface Town {
  country: GeocodeCountry;
  /** [lat, lng] */
  at: readonly [number, number];
  /** Name in every language `names` does not list */
  own: string;
  names: Partial<Record<Locale, string>>;
  /** Other spellings, matched but never shown */
  also?: readonly string[];
  /** Names above that another town bears: « Grenade » is also in Haute-Garonne */
  shared?: readonly string[];
}

const TOWNS: readonly Town[] = [
  { country: 'es', at: [41.6521, -0.8809], own: 'Zaragoza', names: { fr: 'Saragosse', ca: 'Saragossa', pt: 'Saragoça' } },
  { country: 'es', at: [41.3826, 2.1771], own: 'Barcelona', names: { fr: 'Barcelone' } },
  { country: 'es', at: [41.3595, 2.0996], own: 'L\'Hospitalet de Llobregat', names: { es: 'Hospitalet de Llobregat' } },
  { country: 'es', at: [41.9793, 2.8199], own: 'Girona', names: { fr: 'Gérone', es: 'Gerona' } },
  { country: 'es', at: [41.6148, 0.6268], own: 'Lleida', names: { fr: 'Lérida', es: 'Lérida', pt: 'Lérida' } },
  { country: 'es', at: [41.1172, 1.2546], own: 'Tarragona', names: { fr: 'Tarragone' } },
  { country: 'es', at: [42.2666, 2.9638], own: 'Figueres', names: { es: 'Figueras' } },
  { country: 'es', at: [42.4208, 2.8728], own: 'La Jonquera', names: { es: 'La Junquera' } },
  { country: 'es', at: [43.3224, -1.9839], own: 'San Sebastián', names: { fr: 'Saint-Sébastien', ca: 'Sant Sebastià' }, also: ['Donostia', 'Donostia / San Sebastián'], shared: ['Saint-Sébastien'] },
  { country: 'es', at: [43.3383, -1.7888], own: 'Irun', names: { es: 'Irún' } },
  { country: 'es', at: [42.8182, -1.6440], own: 'Pamplona', names: { fr: 'Pampelune' }, also: ['Iruña', 'Pamplona / Iruña'] },
  { country: 'es', at: [43.2630, -2.9350], own: 'Bilbao', names: { pt: 'Bilbau' }, also: ['Bilbo'] },
  { country: 'es', at: [42.8465, -2.6724], own: 'Vitoria-Gasteiz', names: { es: 'Vitoria', ca: 'Vitòria' }, also: ['Gasteiz'] },
  { country: 'es', at: [43.3624, -1.7914], own: 'Hondarribia', names: { fr: 'Fontarrabie', es: 'Fuenterrabía' }, also: ['Fontarabie'] },
  { country: 'es', at: [42.1383, -0.4081], own: 'Huesca', names: { ca: 'Osca' } },
  { country: 'es', at: [37.3886, -5.9953], own: 'Sevilla', names: { fr: 'Séville', pt: 'Sevilha', en: 'Seville' } },
  { country: 'es', at: [37.8846, -4.7760], own: 'Córdoba', names: { fr: 'Cordoue', ca: 'Còrdova', pt: 'Córdova' } },
  { country: 'es', at: [37.1735, -3.5995], own: 'Granada', names: { fr: 'Grenade' }, shared: ['Grenade'] },
  { country: 'es', at: [36.5297, -6.2929], own: 'Cádiz', names: { fr: 'Cadix', ca: 'Cadis', pt: 'Cádis' }, shared: ['Cadix'] },
  { country: 'es', at: [36.1312, -5.4474], own: 'Algeciras', names: { fr: 'Algésiras', ca: 'Algesires' } },
  { country: 'es', at: [43.3455, -8.4139], own: 'A Coruña', names: { fr: 'La Corogne', es: 'La Coruña', ca: 'La Corunya', pt: 'Corunha' }, also: ['Corunna'] },
  { country: 'es', at: [42.3439, -7.8649], own: 'Ourense', names: { es: 'Orense' } },
  { country: 'es', at: [42.8804, -8.5459], own: 'Santiago de Compostela', names: { fr: 'Saint-Jacques-de-Compostelle', ca: 'Santiago de Compostel·la' } },
  { country: 'es', at: [39.4697, -0.3763], own: 'València', names: { fr: 'Valence', es: 'Valencia', pt: 'Valência', en: 'Valencia' }, shared: ['Valence'] },
  { country: 'es', at: [38.3436, -0.4882], own: 'Alicante', names: { ca: 'Alacant' }, also: ['Alacant / Alicante', 'Alicante / Alacant'] },
  { country: 'es', at: [39.8559, -4.0243], own: 'Toledo', names: { fr: 'Tolède' } },
  { country: 'es', at: [40.9652, -5.6640], own: 'Salamanca', names: { fr: 'Salamanque' } },
  { country: 'es', at: [40.9481, -4.1172], own: 'Segovia', names: { fr: 'Ségovie', ca: 'Segòvia', pt: 'Segóvia' } },
  { country: 'es', at: [39.5696, 2.6501], own: 'Palma', names: { es: 'Palma de Mallorca', en: 'Palma de Mallorca', pt: 'Palma de Maiorca' }, also: ['Palma de Majorque'] },
  { country: 'es', at: [40.3437, -1.1082], own: 'Teruel', names: { ca: 'Terol' } },
  { country: 'es', at: [37.9924, -1.1305], own: 'Murcia', names: { fr: 'Murcie', ca: 'Múrcia', pt: 'Múrcia' } },
  { country: 'es', at: [37.6155, -0.9875], own: 'Cartagena', names: { fr: 'Carthagène' } },
  { country: 'es', at: [42.3576, 1.4560], own: 'La Seu d\'Urgell', names: { es: 'Seo de Urgel' }, also: ['La Seo de Urgel'] },
  { country: 'es', at: [42.7018, 0.7955], own: 'Vielha', names: { es: 'Viella' }, also: ['Vielha e Mijaran'], shared: ['Viella'] },
  { country: 'es', at: [42.2632, 3.1755], own: 'Roses', names: { es: 'Rosas' } },
  { country: 'pt', at: [38.7078, -9.1366], own: 'Lisboa', names: { fr: 'Lisbonne', en: 'Lisbon' } },
  { country: 'pt', at: [41.1502, -8.6103], own: 'Porto', names: { es: 'Oporto' } },
  { country: 'pt', at: [41.8071, -6.7590], own: 'Bragança', names: { fr: 'Bragance', es: 'Braganza' } },
  { country: 'ad', at: [42.5069, 1.5212], own: 'Andorra la Vella', names: { fr: 'Andorre-la-Vieille', es: 'Andorra la Vieja', pt: 'Andorra-a-Velha' } },
  { country: 'ad', at: [42.5447, 1.7335], own: 'El Pas de la Casa', names: { fr: 'Le Pas de la Case', en: 'Pas de la Casa', pt: 'Pas de la Casa' } },
  { country: 'ad', at: [42.4669, 1.4923], own: 'Sant Julià de Lòria', names: { es: 'San Julián de Loria' }, also: ['Saint-Julien-de-Loria'] },
  { country: 'lu', at: [49.6113, 6.1298], own: 'Luxembourg', names: { es: 'Luxemburgo', ca: 'Luxemburg', pt: 'Luxemburgo' }, also: ['Lëtzebuerg'] },
  { country: 'fr', at: [42.7015, 2.9028], own: 'Perpignan', names: { es: 'Perpiñán', ca: 'Perpinyà', pt: 'Perpinhã' } },
  { country: 'fr', at: [44.8519, -0.5879], own: 'Bordeaux', names: { es: 'Burdeos', ca: 'Bordeus', pt: 'Bordéus' } },
  { country: 'fr', at: [43.6041, 1.4338], own: 'Toulouse', names: { ca: 'Tolosa de Llenguadoc' }, also: ['Tolosa'], shared: ['Tolosa'] },
  { country: 'fr', at: [43.2820, 5.4050], own: 'Marseille', names: { es: 'Marsella', ca: 'Marsella', pt: 'Marselha' }, also: ['Marseilles'] },
  { country: 'fr', at: [43.7127, 7.2553], own: 'Nice', names: { es: 'Niza', ca: 'Niça' } },
  { country: 'fr', at: [43.4885, -1.4666], own: 'Bayonne', names: { es: 'Bayona', ca: 'Baiona', pt: 'Baiona' }, shared: ['Bayona', 'Baiona'] },
  { country: 'fr', at: [43.6105, 3.8705], own: 'Montpellier', names: { ca: 'Montpeller' } },
  { country: 'fr', at: [48.8590, 2.3470], own: 'Paris', names: { es: 'París', ca: 'París' } },
  { country: 'fr', at: [45.7580, 4.8350], own: 'Lyon', names: { ca: 'Lió' }, also: ['Lião'] },
  { country: 'fr', at: [43.1667, 3.0501], own: 'Narbonne', names: { es: 'Narbona', ca: 'Narbona', pt: 'Narbona' } },
  { country: 'fr', at: [43.2068, 2.3494], own: 'Carcassonne', names: { es: 'Carcasona', ca: 'Carcassona' } },
  { country: 'fr', at: [43.3433, 3.2335], own: 'Béziers', names: { ca: 'Besiers' } },
  { country: 'fr', at: [42.4670, 2.8600], own: 'Le Perthus', names: { ca: 'El Pertús' } },
  { country: 'fr', at: [42.5213, 2.8430], own: 'Le Boulou', names: { ca: 'El Voló' } },
  { country: 'fr', at: [43.3608, -1.7596], own: 'Hendaye', names: { es: 'Hendaya', ca: 'Hendaia', pt: 'Hendaia' } },
  { country: 'fr', at: [43.3919, -1.6331], own: 'Saint-Jean-de-Luz', names: { es: 'San Juan de Luz', ca: 'Sant Joan Lohitzune' }, also: ['Donibane Lohizune'] },
  { country: 'fr', at: [48.5798, 7.7615], own: 'Strasbourg', names: { es: 'Estrasburgo', ca: 'Estrasburg', pt: 'Estrasburgo' } },
  { country: 'fr', at: [43.9363, 4.8489], own: 'Avignon', names: { es: 'Aviñón', ca: 'Avinyó', pt: 'Avinhão' } },
  { country: 'fr', at: [51.0283, 2.3465], own: 'Dunkerque', names: { pt: 'Dunquerque', en: 'Dunkirk' } },
  { country: 'fr', at: [42.6195, 2.4291], own: 'Prades', names: { es: 'Prada', ca: 'Prada' }, also: ['Prada de Conflent'], shared: ['Prades'] },
  { country: 'fr', at: [42.4342, 1.9542], own: 'Bourg-Madame', names: { ca: 'La Guingueta d\'Ix' } },
  { country: 'fr', at: [42.5186, 3.0759], own: 'Collioure', names: { es: 'Colliure', ca: 'Cotlliure' } },
  { country: 'fr', at: [46.1575, -1.1706], own: 'La Rochelle', names: { es: 'La Rochela' } },
];

/** Shorter than this and the start of a name says too little */
const MIN_LETTERS = 4;

/**
 * A result of the same name this close is the town itself: a source may give
 * the middle of a municipality that spans tens of kilometres.
 */
const SAME_TOWN_KM = 15;

export interface TownMatch {
  row: GeocodeResult;
  country: GeocodeCountry;
  /** The text is one of the town's names, not just its start */
  whole: boolean;
  /** The text is one of the town's names, whole, and no other town's */
  certain: boolean;
  /** The text is the town's own name or its start, which the source of its country knows */
  local: boolean;
  /** Whether a source's result is this town, whatever language it names it in */
  covers(result: GeocodeResult): boolean;
}

const spellings = (town: Town): string[] => [
  town.own,
  ...Object.values(town.names),
  ...(town.also ?? []),
];

/** « jonquera » finds « La Jonquera », « hospitalet » « L'Hospitalet » */
export const withoutArticle = (name: string): string => name.replace(/^(?:(?:la|le|el|a) |l')/i, '');

/**
 * The town the text typed names in any of the app's languages, called by its
 * name in `locale`. The start of a name is enough from four letters, as long
 * as it is the start of one town only (« sant » begins four of them).
 */
export function findTown(query: string, locale: Locale): TownMatch | null {
  const typed = placeKey(query);
  if (typed.replace(/ /g, '').length < MIN_LETTERS) return null;
  const named = (name: string) => isName(name, query) || isName(withoutArticle(name), query);
  const begins = (name: string) =>
    allowsEnye(name, query) && (nameBegins(name, query) || nameBegins(withoutArticle(name), query));
  let town = TOWNS.find((t) => spellings(t).some(named));
  const whole = town !== undefined;
  if (!town) {
    const begun = TOWNS.filter((t) => spellings(t).some(begins));
    if (begun.length !== 1) return null;
    town = begun[0];
  }
  const { country, at, own, names, shared } = town;
  const point = { lat: at[0], lng: at[1] };
  const keys = new Set(spellings(town).map(placeKey));
  return {
    row: { label: names[locale] ?? own, sublabel: '', country, point, kind: 'locality' },
    country,
    whole,
    certain: whole && !shared?.some(named),
    local: begins(own),
    covers: (result) =>
      (result.kind === 'locality' || result.kind === 'hamlet') &&
      keys.has(placeKey(result.label)) &&
      haversineKm(point, result.point) <= SAME_TOWN_KM,
  };
}
