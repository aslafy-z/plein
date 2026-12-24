import type { VehicleId } from '../data/types';

interface Range {
  min: number;
  max: number;
}

/** What the sliders of each profile can set: litres, and litres per 100 km */
export const VEHICLE_RANGES: Record<
  VehicleId,
  { tank: Range & { step: number }; consumption: Range & { step: number } }
> = {
  car: { tank: { min: 30, max: 100, step: 5 }, consumption: { min: 3, max: 20, step: 0.5 } },
  motorcycle: { tank: { min: 5, max: 30, step: 1 }, consumption: { min: 3, max: 12, step: 0.5 } },
};

const union = (key: 'tank' | 'consumption'): Range => {
  const all = Object.values(VEHICLE_RANGES).map((v) => v[key]);
  return { min: Math.min(...all.map((r) => r.min)), max: Math.max(...all.map((r) => r.max)) };
};

/** What a saved value or a shared link is held to, whatever the vehicle */
export const TANK_RANGE = union('tank');
export const CONSUMPTION_RANGE = union('consumption');
