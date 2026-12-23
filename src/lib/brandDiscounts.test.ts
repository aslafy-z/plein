import { describe, expect, it } from 'vitest';
import type { Station } from '../data/types';
import { listedPrice, netPrices, netStations, validDiscounts, withDiscount } from './brandDiscounts';

const station = (id: string, brand: string | undefined, diesel: number) =>
  ({ id, brand, prices: { diesel: { value: diesel, updatedAt: '2026-12-23T08:00:00Z' } } }) as Station;

describe('netStations', () => {
  const leclerc = station('fr-1', 'E.Leclerc', 1.849);
  const total = station('fr-2', 'TotalEnergies', 1.82);

  it('takes the discount off its brand, and keeps the listed price beside', () => {
    const [a, b] = netStations([leclerc, total], { 'E.Leclerc': 5 });
    expect(a.prices.diesel).toEqual({ value: 1.799, listed: 1.849, updatedAt: '2026-12-23T08:00:00Z' });
    expect(b).toBe(total);
    expect(leclerc.prices.diesel?.value).toBe(1.849);
  });

  it('hands the same array back without a discount', () => {
    const all = [leclerc, total];
    expect(netStations(all, {})).toBe(all);
  });

  it('never applies to a station without a known brand', () => {
    const none = station('fr-3', undefined, 1.8);
    expect(netStations([none], { 'E.Leclerc': 5 })[0]).toBe(none);
  });
});

describe('netPrices', () => {
  it('reads the brand off a full name, the only one a favorite keeps', () => {
    const { prices } = station('fr-1', undefined, 1.849);
    expect(netPrices(prices, 'E.Leclerc · Auch', { 'E.Leclerc': 5 }).diesel?.value).toBe(1.799);
  });
});

describe('listedPrice', () => {
  it("is the station's own price, discounted or not", () => {
    expect(listedPrice({ value: 1.799, listed: 1.849 })).toBe(1.849);
    expect(listedPrice({ value: 1.82 })).toBe(1.82);
  });
});

describe('withDiscount', () => {
  it('sets, bounds and removes one brand', () => {
    expect(withDiscount({ Avia: 2 }, 'Esso', 3)).toEqual({ Avia: 2, Esso: 3 });
    expect(withDiscount({}, 'Esso', 99)).toEqual({ Esso: 30 });
    expect(withDiscount({ Avia: 2, Esso: 1 }, 'Esso', 0)).toEqual({ Avia: 2 });
  });
});

describe('validDiscounts', () => {
  it('drops what is not a discount', () => {
    expect(
      validDiscounts({ Avia: 2, Esso: 0, Shell: 31, BP: 1.5, Repsol: '3', independent: 4, Unknown: 3 }),
    ).toEqual({ Avia: 2 });
    for (const raw of [null, 'x', 3]) expect(validDiscounts(raw)).toEqual({});
  });
});
