// The driver's loyalty discounts: cents off a litre, by brand group. They are
// taken off once, where the stations leave the store, so that every ranking,
// saving and trip cost works on what the driver pays. The caches and the
// shared links keep the station's own price.
import type { FuelId, FuelPrice, Station } from '../data/types';
import { brandGroup, INDEPENDENT_BRAND_ID, KNOWN_BRAND_GROUPS } from './brandIcons';

/** Whole cents per litre, 1 to MAX_DISCOUNT_CENTS, keyed by brand group */
export type BrandDiscounts = Partial<Record<string, number>>;

export const MAX_DISCOUNT_CENTS = 30;

/** Brands a discount can be entered for */
export const DISCOUNT_BRANDS = KNOWN_BRAND_GROUPS.filter((g) => g !== INDEPENDENT_BRAND_ID);

/** What storage holds, less anything that is not a discount */
export function validDiscounts(raw: unknown): BrandDiscounts {
  if (typeof raw !== 'object' || raw === null) return {};
  return Object.fromEntries(
    Object.entries(raw).filter(
      ([brand, cents]) =>
        DISCOUNT_BRANDS.includes(brand) &&
        Number.isInteger(cents) &&
        cents >= 1 &&
        cents <= MAX_DISCOUNT_CENTS,
    ),
  );
}

/** `discounts` with one brand changed; 0 takes it out */
export function withDiscount(
  discounts: BrandDiscounts,
  brand: string,
  cents: number,
): BrandDiscounts {
  const { [brand]: _, ...others } = discounts;
  return cents > 0 ? { ...others, [brand]: Math.min(cents, MAX_DISCOUNT_CENTS) } : others;
}

/** Prices with the discount taken off. `brand` may be a station's full name. */
export function netPrices(
  prices: Station['prices'],
  brand: string | undefined,
  discounts: BrandDiscounts,
): Station['prices'] {
  const cents = discounts[brandGroup(brand)];
  if (!cents) return prices;
  const net: Station['prices'] = {};
  for (const [fuel, price] of Object.entries(prices) as [FuelId, FuelPrice][]) {
    // To the tenth of a cent, the precision of the sources
    net[fuel] = { ...price, value: Math.round(price.value * 1000 - cents * 10) / 1000, listed: price.value };
  }
  return net;
}

/** The same array, and the same stations, where no discount applies */
export function netStations<S extends Station>(stations: S[], discounts: BrandDiscounts): S[] {
  if (!Object.keys(discounts).length) return stations;
  return stations.map((s) => {
    const prices = netPrices(s.prices, s.brand, discounts);
    return prices === s.prices ? s : { ...s, prices };
  });
}

/** The price on the station's own sign */
export function listedPrice(price: FuelPrice): number {
  return price.listed ?? price.value;
}
