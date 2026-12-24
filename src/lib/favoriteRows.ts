import {
  effectiveFuel,
  effectivePrice,
  loadedStationTier,
  priceCents,
  roadReachOf,
  type AppStore,
  type FavoriteStation,
} from '../state/store';
import type { Station } from '../data/types';
import { haversineKm } from './geo';
import { knownClosed } from './hours';
import { fuelOutage } from './outages';
import { distinctNames } from './stationNames';
import { netPrices } from './brandDiscounts';
import { isOldPrice } from './priceAge';
import { priceMove, type PriceMove } from './priceMoves';
import type { PinTier } from './pricePin';

export interface FavoriteRow {
  f: FavoriteStation;
  /** Its name, with the street when another favorite has the same one */
  name: string;
  /** The station, when the loaded area has it */
  live?: Station;
  price: number | null;
  /** The station's own price, where a discount applies */
  listed?: number;
  /** The highest price the law allows */
  maximum?: true;
  /** The source's own stamp, else when the price was read */
  updatedAt?: string;
  /** Too old to be compared */
  old: boolean;
  /** How its price moved since the one read before; none for an old price */
  move: PriceMove | null;
  /** Known to be closed now: only the loaded area gives the hours */
  closed: boolean;
  tier: PinTier;
  /** Read, and out of the selected fuel: not a price still to load */
  outOfStock: boolean;
  /** Read, and the station does not sell the selected fuel */
  notSold: boolean;
  distKm: number;
  estimated: boolean;
}

/** How the price of a favorite moved, from what this device has read of it */
export function favoriteMove(
  app: Pick<AppStore, 'favoritePrices' | 'fuel' | 'hoursAt'>,
  s: Pick<Station, 'id' | 'prices'>,
): PriceMove | null {
  const fuel = effectiveFuel(s, app.fuel);
  const price = effectivePrice(s, app.fuel);
  if (!fuel || !price || isOldPrice(price, app.fuel, app.hoursAt)) return null;
  // Read before the discounts, which are the user's own
  const value = price.listed ?? price.value;
  return priceMove(app.favoritePrices[s.id]?.seen?.[fuel], value, app.hoursAt);
}

/** The favorites, each with the price the app has for it: the loaded area's
    when it covers the station, the one kept for favorites otherwise */
export function favoriteRows(app: AppStore): FavoriteRow[] {
  const names = distinctNames(
    app.favorites.map((f) => ({ ...f, address: f.address ?? '', city: f.city ?? '' })),
  );
  return app.favorites.map((f) => {
    const live = app.stations.data.find((s) => s.id === f.id);
    const held = live ? undefined : app.favoritePrices[f.id];
    const priced =
      live ??
      (held
        ? {
            id: f.id,
            prices: netPrices(held.prices, f.name, app.brandDiscounts),
            outages: held.outages,
          }
        : null);
    const info = priced ? effectivePrice(priced, app.fuel) : undefined;
    const price = info?.value ?? null;
    const updatedAt =
      info?.updatedAt ??
      (price != null && held ? new Date(held.fetchedAt).toISOString() : undefined);
    const outOfStock = priced != null && fuelOutage(priced, app.fuel) != null;
    const { distKm, estimated } = roadReachOf(haversineKm(app.userPos, f), app.roadReach[f.id]);
    return {
      f,
      name: names.get(f.id) ?? f.name,
      live,
      price,
      listed: info?.listed,
      maximum: info?.maximum,
      updatedAt,
      old: info != null && isOldPrice({ ...info, updatedAt }, app.fuel, app.hoursAt),
      move: priced && !outOfStock ? favoriteMove(app, priced) : null,
      closed: live != null && knownClosed(live, new Date(app.hoursAt)),
      tier: loadedStationTier(app, f.id),
      outOfStock,
      notSold: priced != null && price == null && !outOfStock,
      distKm,
      estimated,
    };
  });
}

/** The lowest price that can be compared, in cents: what the others are above */
export function lowestFavoriteCents(rows: Pick<FavoriteRow, 'price' | 'old'>[]): number | null {
  const cents = rows.flatMap((r) => (r.price != null && !r.old ? [priceCents(r.price)] : []));
  return cents.length ? Math.min(...cents) : null;
}
