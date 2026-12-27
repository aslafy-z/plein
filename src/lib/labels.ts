// Id → display label. Everything the app stores, filters on or puts in a link
// is an English id; this is the single place those ids become words, and the
// words themselves live in the message catalog.
import { m } from '../paraglide/messages.js';
import { getLocale } from '../paraglide/runtime.js';
import type {
  DataSourceId,
  ExtraProductId,
  FuelId,
  FuelOutage,
  GeocodeCountry,
  GeocodeResult,
  ServiceTag,
  VehicleId,
} from '../data/types';
import { EXTRA_PRODUCT_IDS, SERVICE_TAGS } from '../data/types';
import { INDEPENDENT_BRAND_ID } from './brandIcons';
import type { Accent, Theme } from './colorScheme';
import {
  calendarDay,
  clockLabel,
  dayMonthLabel,
  fmtPrice,
  listLabel,
  minutesLabel,
  pastDayLabel,
  weekdayClockLabel,
  weekdayLabel,
} from './format';
import type { PlanStopRole } from '../state/selectors';
import type { GeoNotice, ZoneTag } from '../state/store';
import type { OpenStatus } from './hours';
import { outageStart } from './outages';
import type { PriceMove } from './priceMoves';

export function fuelLabel(id: FuelId): string {
  switch (id) {
    case 'diesel':
      return m.fuel_diesel();
    case 'e10':
      return m.fuel_e10();
    case 'unleaded98':
      return m.fuel_unleaded98();
    case 'unleaded95':
      return m.fuel_unleaded95();
    case 'e85':
      return m.fuel_e85();
    case 'lpg':
      return m.fuel_lpg();
  }
}

/** What a price pin is called, its star said in words */
export const pinLabel = (name: string, price: string, favorite: boolean): string =>
  favorite ? m.map_pin_favorite_label({ name, price }) : m.map_pin_label({ name, price });

/** Title of a stop of the plan, `index` counted from 0 */
export function planStopLabel(role: PlanStopRole, index: number, count: number): string {
  const place = { index: index + 1, count };
  switch (role) {
    case 'picked':
      return count > 1 ? m.ribbon_plan_stop_index_picked(place) : m.ribbon_picked_stop();
    case 'needed':
      return m.ribbon_plan_stop_index_needed(place);
    case 'advised':
      return count > 1 ? m.ribbon_plan_stop_index(place) : m.ribbon_recommended_stop();
  }
}

export function serviceTagLabel(id: ServiceTag): string {
  switch (id) {
    case 'open24h':
      return m.service_open24h();
    case 'carWash':
      return m.service_car_wash();
    case 'shop':
      return m.service_shop();
    case 'airPump':
      return m.service_air_pump();
    case 'toilets':
      return m.service_toilets();
    case 'food':
      return m.service_food();
    case 'truckLane':
      return m.service_truck_lane();
    case 'additives':
      return m.service_additives();
    case 'adBlue':
      // A trademark, spelled the same in all five locales — the catalog
      // already carries it for the product chip, so there is one entry, not two
      return m.product_adblue();
  }
}

export function vehicleLabel(id: VehicleId): string {
  return id === 'motorcycle' ? m.vehicle_motorcycle() : m.vehicle_car();
}

export function themeLabel(theme: Theme): string {
  return theme === 'light' ? m.settings_theme_light() : m.settings_theme_dark();
}

export function accentLabel(accent: Accent): string {
  switch (accent) {
    case 'green':
      return m.settings_accent_green();
    case 'turquoise':
      return m.settings_accent_turquoise();
    case 'blue':
      return m.settings_accent_blue();
    case 'violet':
      return m.settings_accent_violet();
  }
}

/**
 * Brand groups are enseigne names — proper nouns no locale translates. Only
 * the catch-all group is a real id and needs the catalog.
 */
export function brandGroupLabel(group: string): string {
  return group === INDEPENDENT_BRAND_ID ? m.brand_independent() : group;
}

/** A country the search covers, as the active locale names it */
export function countryName(country: GeocodeCountry): string {
  switch (country) {
    case 'fr':
      return m.place_france();
    case 'es':
      return m.place_spain();
    case 'ad':
      return m.place_andorra();
    case 'pt':
      return m.place_portugal();
    case 'lu':
      return m.place_luxembourg();
  }
}

/** Several countries in one phrase: « Spain and Portugal » */
export function countriesLabel(countries: readonly GeocodeCountry[]): string {
  return listLabel(countries.map(countryName));
}

/** Where the app has prices: overseas France, Madeira and the Azores have none */
export function coverageLabel(countries: readonly GeocodeCountry[]): string {
  return listLabel(
    countries.map((country) => {
      if (country === 'fr') return m.place_france_covered();
      return country === 'pt' ? m.place_portugal_covered() : countryName(country);
    }),
  );
}

/**
 * Where a search result is, in one line. Most sources spell it out themselves
 * — « Gironde », « Girona » — and that proper noun passes straight through.
 * Andorra's returns the parish alone and Portugal's an OSM district, so the
 * app names the country, and it has to follow a language switch like any
 * other sentence.
 */
export function placeSublabel(place: GeocodeResult): string {
  if (place.kind === 'point') return m.place_point();
  if (place.abroad) {
    const country = new Intl.DisplayNames([getLocale()], { type: 'region' }).of(place.abroad);
    return [country, place.sublabel].filter(Boolean).join(' · ');
  }
  switch (place.country) {
    case 'ad':
      return place.sublabel ? m.place_andorra_parish({ parish: place.sublabel }) : m.place_andorra();
    case 'pt':
      return place.sublabel
        ? m.place_portugal_district({ district: place.sublabel })
        : m.place_portugal();
    case 'lu':
      return place.sublabel
        ? m.place_luxembourg_canton({ canton: place.sublabel })
        : m.place_luxembourg();
    case 'es':
      return place.sublabel || m.place_spain();
    case 'fr':
      return place.sublabel || m.place_france();
    default:
      return place.sublabel;
  }
}

function extraProductLabel(id: ExtraProductId): string {
  switch (id) {
    case 'dieselPremium':
      return m.product_diesel_premium();
    case 'petrolPremium':
      return m.product_petrol_premium();
    case 'agriculturalDiesel':
      return m.product_agricultural_diesel();
    case 'adBlue':
      return m.product_adblue();
    case 'cng':
      return m.product_cng();
    case 'lng':
      return m.product_lng();
    case 'bioCng':
      return m.product_bio_cng();
    case 'bioLng':
      return m.product_bio_lng();
    case 'hydrogen':
      return m.product_hydrogen();
    case 'renewableDiesel':
      return m.product_renewable_diesel();
    case 'renewablePetrol':
      return m.product_renewable_petrol();
    case 'biodiesel':
      return m.product_biodiesel();
    case 'bioethanol':
      return m.product_bioethanol();
    case 'heatingOilDelivered':
      return m.product_heating_oil_delivered();
    case 'heatingOilOnSite':
      return m.product_heating_oil_on_site();
  }
}

/** The services the gouv flux publishes, as free text in French */
const FRENCH_SERVICES = new Map<string, () => string>([
  ['Boutique alimentaire', () => m.service_shop()],
  ['Boutique non alimentaire', () => m.service_shop()],
  ['Carburant additivé', () => m.service_additives()],
  ["Vente d'additifs carburants", () => m.service_additives()],
  ['Station de gonflage', () => m.service_air_pump()],
  ['Lavage automatique', () => m.service_auto_wash()],
  ['Lavage manuel', () => m.service_hand_wash()],
  ['Vente de gaz domestique (Butane, Propane)', () => m.service_bottled_gas()],
  ['Automate CB 24/24', () => m.service_card_24h()],
  ['Piste poids lourds', () => m.service_truck_lane()],
  ['DAB (Distributeur automatique de billets)', () => m.service_cash_machine()],
  ['Toilettes publiques', () => m.service_toilets()],
  ['Relais colis', () => m.service_parcels()],
  ['Restauration à emporter', () => m.service_takeaway()],
  ['Laverie', () => m.service_laundry()],
  ['Location de véhicule', () => m.service_car_rental()],
  ['Wifi', () => m.service_wifi()],
  ['Services réparation / entretien', () => m.service_repairs()],
  ['Restauration sur place', () => m.service_restaurant()],
  ['Bornes électriques', () => m.service_ev_charging()],
  ['Vente de fioul domestique', () => m.service_heating_oil()],
  ['Vente de pétrole lampant', () => m.service_paraffin()],
  ['Espace bébé', () => m.service_baby_area()],
  ['Bar', () => m.service_bar()],
  ['Douches', () => m.service_showers()],
  ['Aire de camping-cars', () => m.service_motorhomes()],
  ['GNV', () => m.service_cng()],
]);

/**
 * A `Station.services` entry: a known service or product id becomes catalog
 * copy, and so do the free texts of the gouv flux. One that is not in the list
 * passes straight through.
 */
export function serviceLabel(raw: string): string {
  if (EXTRA_PRODUCT_IDS.includes(raw as ExtraProductId)) {
    return extraProductLabel(raw as ExtraProductId);
  }
  if (SERVICE_TAGS.includes(raw as ServiceTag)) {
    // The chip has room for the full sentence here, unlike the filter pill
    return raw === 'open24h' ? m.service_open24h_filter() : serviceTagLabel(raw as ServiceTag);
  }
  return FRENCH_SERVICES.get(raw)?.() ?? raw;
}

/** The services of a station in words, each idea once */
export function serviceList(services: readonly string[]): { id: string; label: string }[] {
  const seen = new Set<string>();
  return services
    .map((id) => ({ id, label: serviceLabel(id) }))
    .filter(({ label }) => !seen.has(label) && seen.add(label));
}

/** When a station opens or closes. The hour goes along for the languages whose
    preposition changes at one o'clock (« a la 1:00 », « a las 6:30 »). */
function clockTime(status: OpenStatus): { label: string; hour: number } {
  const at = status.atMinutes ?? 0;
  return { label: minutesLabel(at), hour: Math.floor(at / 60) % 24 };
}

/** Chip label of a station's opening status, e.g. « Open · closes at 8:30 PM » */
export function openStatusLabel(status: OpenStatus): string {
  const boundary = clockTime(status);
  if (status.holiday) {
    const usual = { time: boundary.label, hour: boundary.hour };
    if (status.kind === 'openUntil') return m.hours_holiday_until(usual);
    return status.kind === 'opensAt' ? m.hours_holiday_opens(usual) : m.hours_holiday();
  }
  switch (status.kind) {
    case 'open24h':
      return m.hours_open_24h();
    case 'open':
      return m.hours_open();
    case 'openUntil':
      return m.hours_open_until({ time: boundary.label, hour: boundary.hour });
    case 'closedToday':
      return m.hours_closed_today();
    case 'opensAt':
      return m.hours_opens_at({ time: boundary.label, hour: boundary.hour });
    case 'closed':
      return m.hours_closed();
  }
}

/** When a trip gets somewhere, on the clock of that place, with the day when
    it is not the reader's today */
export function arrivalTimeLabel(at: number, timeZone?: string, now = Date.now()): string {
  const date = new Date(at);
  const days = calendarDay(at, timeZone) - calendarDay(now);
  if (days === 0) return clockLabel(date, timeZone);
  if (days === 1) return m.time_tomorrow({ time: clockLabel(date, timeZone) });
  return weekdayClockLabel(date, timeZone);
}

/** Opening status of a trip stop when the trip gets there, at `time` (`arrivalTimeLabel`) */
export function stopHoursLabel(status: OpenStatus, time: string): string {
  // Shut at that hour on any day; when it opens on a holiday, nobody knows
  if (status.holiday) return status.open ? m.ribbon_stop_holiday({ time }) : m.ribbon_stop_closed({ time });
  const { label: boundary, hour } = clockTime(status);
  switch (status.kind) {
    case 'open24h':
    case 'open':
      return m.ribbon_stop_open({ time });
    case 'openUntil':
      return m.ribbon_stop_open_until({ time, close: boundary, hour });
    case 'opensAt':
      return m.ribbon_stop_opens_at({ time, open: boundary, hour });
    case 'closedToday':
    case 'closed':
      return m.ribbon_stop_closed({ time });
  }
}

/** Note on a fuel row of the station detail: « out of stock since 14:05 » */
export function outageNote(outage: FuelOutage, now = Date.now()): string {
  const start = outageStart(outage, now);
  switch (start.kind) {
    case 'today':
      return m.detail_fuel_out_today({ time: clockLabel(new Date(start.at)) });
    case 'day':
      return m.detail_fuel_out_day({ date: pastDayLabel(start.at, now) });
    case 'unknown':
      return m.detail_fuel_out();
  }
}

/** One-word status for the inline « 2.3 km · open · Upd. … » summaries */
export function openStatusShort(status: OpenStatus): string {
  if (status.kind === 'open24h') return m.hours_short_open_24h();
  if (!status.open) return m.hours_short_closed();
  return status.holiday ? m.hours_short_holiday() : m.hours_short_open();
}

/**
 * Title of a data source in Settings — the country leads, then the domain
 * (« France · prix-carburants.gouv.fr »). The country name follows the
 * locale, the domain is a proper noun and stays as it is.
 */
export function sourceTitle(id: DataSourceId): string {
  switch (id) {
    case 'auto':
      return m.source_auto_title();
    case 'fr':
      return m.source_fr_title();
    case 'es':
      return m.source_es_title();
    case 'ad':
      return m.source_ad_title();
    case 'pt':
      return m.source_pt_title();
    case 'lu':
      return m.source_lu_title();
    case 'demo':
      return m.source_demo_title();
  }
}

export function sourceSublabel(id: DataSourceId): string {
  switch (id) {
    case 'auto':
      return m.source_auto_sub();
    case 'fr':
      return m.source_fr_sub();
    case 'es':
      return m.source_es_sub();
    case 'ad':
      return m.source_ad_sub();
    case 'pt':
      return m.source_pt_sub();
    case 'lu':
      return m.source_lu_sub();
    case 'demo':
      return m.source_demo_sub();
  }
}

/** What the map says about the position it shows (`selectGeoNotice`) */
export function geoNoticeLabel(notice: GeoNotice): string {
  switch (notice) {
    case 'locating':
      return m.map_locating();
    case 'offLastKnown':
      return m.map_geo_last_known();
    case 'offDefault':
      return m.map_geo_default_pos();
    case 'old':
      return m.map_geo_old();
  }
}

/** What the zone card says beside its price */
export function zoneTagLabel(tag: ZoneTag): string {
  if (tag.kind === 'cheapest') return m.sheet_tag_cheapest();
  if (tag.kind === 'nearest') return m.sheet_tag_nearest();
  const delta = fmtPrice(tag.amount);
  switch (tag.gain?.kind) {
    case 'open':
      return m.sheet_tag_open({ delta });
    case 'closer':
      return m.sheet_tag_closer({ delta, km: tag.gain.km });
    default:
      return m.sheet_row_delta({ delta });
  }
}

/** « −0,03 € depuis lundi » */
export function priceMoveLabel({ delta, since, days }: PriceMove): string {
  const signed = `${delta < 0 ? '−' : '+'}${fmtPrice(Math.abs(delta))}`;
  if (days === 0) return m.price_moved_today({ delta: signed });
  return days < 7
    ? m.price_moved_since_weekday({ delta: signed, day: weekdayLabel(since) })
    : m.price_moved_since_date({ delta: signed, day: dayMonthLabel(since) });
}
