// The ferries of a trip. Their kilometres are part of the route, on which every
// station has its place, but the car does not drive them.
import type { Crossing, Route } from '../data/types';

/** Kilometres and minutes at sea between two places of the route */
export function atSea(route: Route, fromKm: number, toKm: number): { km: number; min: number } {
  let km = 0;
  let min = 0;
  for (const c of route.crossings ?? []) {
    const over = Math.min(toKm, c.toKm) - Math.max(fromKm, c.fromKm);
    if (over <= 0) continue;
    km += over;
    min += (c.durationMin * over) / (c.toKm - c.fromKm);
  }
  return { km, min };
}

/** Kilometres driven between two places of the route */
export const drivenKm = (route: Route, fromKm: number, toKm: number): number =>
  Math.max(0, toKm - fromKm - atSea(route, fromKm, toKm).km);

/** `drivenKm` from the departure, for the plan. The two ports of a ferry are at
    the same one: a hair per kilometre at sea keeps them in the order of the trip. */
export const planPositionKm = (route: Route, km: number): number =>
  drivenKm(route, 0, km) + atSea(route, 0, km).km * 1e-6;

/** The place of the route reached after `driven` kilometres: never at sea */
export function placeAtDrivenKm(route: Route, driven: number): number {
  let km = driven;
  for (const c of route.crossings ?? []) if (km > c.fromKm) km += c.toKm - c.fromKm;
  return km;
}

/** Average speed at the wheel */
export function drivingSpeedKmh(route: Route): number {
  const minutes = route.durationMin - atSea(route, 0, route.distanceKm).min;
  return minutes > 0 ? (drivenKm(route, 0, route.distanceKm) / minutes) * 60 : 0;
}

/** Minutes between two places of the route, ferries included */
export function minutesBetween(route: Route, fromKm: number, toKm: number): number {
  const sea = atSea(route, fromKm, toKm);
  const speed = drivingSpeedKmh(route);
  // Without a speed, a minute per kilometre
  return sea.min + (toKm - fromKm - sea.km) * (speed > 0 ? 60 / speed : 1);
}

/** The steps of an engine, in order, to the crossings among them */
export function crossingsOf(
  steps: readonly { ferry: boolean; km: number; min: number }[],
): Crossing[] {
  const crossings: Crossing[] = [];
  let at = 0;
  for (const { ferry, km, min } of steps) {
    const last = crossings[crossings.length - 1];
    if (ferry && km > 0) {
      if (last?.toKm === at) {
        last.toKm = at + km;
        last.durationMin += min;
      } else crossings.push({ fromKm: at, toKm: at + km, durationMin: min });
    }
    at += km;
  }
  return crossings;
}
