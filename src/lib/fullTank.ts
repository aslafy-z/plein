// What filling up before the end of a trip saves on the price at its end: the
// border case, where the plan rightly buys only what the trip needs.
import { REFUEL_STOP_MIN, VALUE_OF_TIME_CENTS_PER_MIN } from './fuelEconomics';

/** The prices of the arrival are those of this last stretch */
export const ARRIVAL_STRETCH_KM = 30;

/** Less than this is not worth saying */
const MIN_SAVING_CENTS = 500;

export interface FullTankInput {
  /** Litres the tank still takes at the station, after what the plan buys there */
  roomLitres: number;
  priceMilli: number;
  /** Cheapest price near the arrival */
  arrivalMilli: number;
  /** Minutes the station adds to the trip, for one the plan does not stop at */
  extraStopMin?: number;
}

/**
 * Cents saved at the pump, or null when they do not make up for the time of a
 * stop the plan does without.
 */
export function fullTankSavingCents(input: FullTankInput): number | null {
  const { roomLitres, priceMilli, arrivalMilli, extraStopMin } = input;
  const cents = (roomLitres * (arrivalMilli - priceMilli)) / 10;
  const timeCents =
    extraStopMin == null ? 0 : (extraStopMin + REFUEL_STOP_MIN) * VALUE_OF_TIME_CENTS_PER_MIN;
  return cents - timeCents >= MIN_SAVING_CENTS ? Math.round(cents) : null;
}
