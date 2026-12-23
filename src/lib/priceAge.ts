// How far a price can be trusted, from its own age. The French source keeps
// a price until the station publishes another one, for years if it never
// does. Spain stamps its whole file: its prices never look old here.
import type { FuelPrice } from '../data/types';

const DAY_MS = 86_400_000;
/** Past this the price is shown with its age and wins nothing over a fresher one */
export const OLD_PRICE_MS = 7 * DAY_MS;
/** Past this no fuel stop is planned on it while a plan does without */
export const OUTDATED_PRICE_MS = 30 * DAY_MS;

function olderThan(limitMs: number, price: FuelPrice | undefined, at: number): boolean {
  // An unreadable or missing date says nothing about the price
  const published = price?.updatedAt ? new Date(price.updatedAt).getTime() : NaN;
  return at - published > limitMs;
}

export const isOldPrice = (price: FuelPrice | undefined, at: number): boolean =>
  olderThan(OLD_PRICE_MS, price, at);

export const isOutdatedPrice = (price: FuelPrice | undefined, at: number): boolean =>
  olderThan(OUTDATED_PRICE_MS, price, at);
