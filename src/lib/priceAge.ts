// How far a price can be trusted, from its own age. The French source keeps
// a price until the station publishes another one, for years if it never
// does. Spain stamps its whole file: its prices never look old here.
import type { FuelId, FuelPrice } from '../data/types';

export const DAY_MS = 86_400_000;

/**
 * Days after which a price is `old` (shown with its age, wins nothing over a
 * fresher one) and `outdated` (no fuel stop is planned on it while a plan does
 * without). Set on the French file of 2026-12-23, each price against the ones
 * under 3 days old in its department: Diesel is 9 cents off at 7 to 14 days
 * and 18 at 14 to 30. E85 stays at 4 cents up to 30 days and LPG under 3
 * whatever its age, as those two rarely move: an old date says little about them.
 */
const MOVING = { old: 7, outdated: 30 };
const STEADY = { old: 30, outdated: 90 };

const limits = (fuel: FuelId) => (fuel === 'e85' || fuel === 'lpg' ? STEADY : MOVING);

function olderThan(days: number, price: FuelPrice | undefined, at: number): boolean {
  // An unreadable or missing date says nothing about the price
  const published = price?.updatedAt ? new Date(price.updatedAt).getTime() : NaN;
  return at - published > days * DAY_MS;
}

/** `fuel` may be the one asked for: E10 and the 95 standing in for it age alike */
export const isOldPrice = (price: FuelPrice | undefined, fuel: FuelId, at: number): boolean =>
  olderThan(limits(fuel).old, price, at);

export const isOutdatedPrice = (price: FuelPrice | undefined, fuel: FuelId, at: number): boolean =>
  olderThan(limits(fuel).outdated, price, at);
