import { describe, expect, it } from 'vitest';
import type { AppStore } from '../state/store';
import { favoriteRows, lowestFavoriteCents } from './favoriteRows';

const NOW = Date.parse('2026-12-23T12:00:00Z');
const at = (days: number) => new Date(NOW - days * 86_400_000).toISOString();
const fav = (id: string) => ({ id, name: id, init: id, city: '', lat: 43.6, lng: 1.4 });

const app = (over: Partial<AppStore>) =>
  ({
    favorites: [fav('a'), fav('b')],
    favoritePrices: {},
    brandDiscounts: {},
    stations: { data: [], status: 'ready' },
    roadReach: {},
    userPos: { lat: 43.6, lng: 1.4 },
    searchPos: { lat: 43.6, lng: 1.4 },
    radius: 10,
    hoursAt: NOW,
    fuel: 'diesel',
    brandSel: [],
    serviceTags: {},
    ...over,
  }) as unknown as AppStore;

describe('favoriteRows', () => {
  it('takes the kept price, dated by its reading when the source gives no date', () => {
    const rows = favoriteRows(
      app({
        favoritePrices: {
          a: { prices: { diesel: { value: 1.7 } }, fetchedAt: NOW - 1000 },
        } as unknown as AppStore['favoritePrices'],
      }),
    );
    expect(rows[0]).toMatchObject({ price: 1.7, old: false, updatedAt: new Date(NOW - 1000).toISOString() });
    expect(rows[1]).toMatchObject({ price: null, old: false, outOfStock: false, notSold: false });
  });

  it('knows a favorite is closed from the loaded area only', () => {
    // NOW is a Wednesday
    const live = {
      ...fav('fr-1'),
      prices: { diesel: { value: 1.7 } },
      services: [],
      tags: [],
      hours: { auto24: false, days: { 3: { closed: true, ranges: [] } } },
    };
    const rows = favoriteRows(
      app({
        favorites: [fav('fr-1'), fav('fr-2')],
        stations: { data: [live], status: 'ready' } as unknown as AppStore['stations'],
      }),
    );
    expect(rows.map((r) => r.closed)).toEqual([true, false]);
  });

  it('tells apart two favorites of the same name, once their address is known', () => {
    const repsol = (id: string, address?: string) => ({ ...fav(id), name: 'Repsol · Girona', city: 'Girona', address });
    const names = (...favorites: AppStore['favorites']) =>
      favoriteRows(app({ favorites })).map((r) => r.name);
    expect(names(repsol('a', 'Carrer del Carme 12'), repsol('b', 'Avinguda de França 200'))).toEqual([
      'Repsol · Carrer del Carme 12',
      'Repsol · Av. de França 200',
    ]);
    expect(names(repsol('a'), repsol('b'))).toEqual(['Repsol · Girona', 'Repsol · Girona']);
  });

  it('tells a fuel the station does not sell from a price not read yet', () => {
    const rows = favoriteRows(
      app({
        favorites: [fav('a')],
        fuel: 'lpg',
        favoritePrices: {
          a: { prices: { diesel: { value: 1.7 } }, fetchedAt: NOW },
        } as unknown as AppStore['favoritePrices'],
      }),
    );
    expect(rows[0]).toMatchObject({ price: null, outOfStock: false, notSold: true });
  });

  it('takes the discount off a kept price, and keeps the listed one', () => {
    const rows = favoriteRows(
      app({
        favorites: [{ ...fav('a'), name: 'E.Leclerc · Auch' }],
        brandDiscounts: { 'E.Leclerc': 5 },
        favoritePrices: {
          a: { prices: { diesel: { value: 1.7 } }, fetchedAt: NOW },
        } as unknown as AppStore['favoritePrices'],
      }),
    );
    expect(rows[0]).toMatchObject({ price: 1.65, listed: 1.7 });
  });

  it('marks a price too old to be compared', () => {
    const rows = favoriteRows(
      app({
        favoritePrices: {
          a: { prices: { diesel: { value: 1.2, updatedAt: at(60) } }, fetchedAt: NOW },
        } as unknown as AppStore['favoritePrices'],
      }),
    );
    expect(rows[0].old).toBe(true);
  });
});

describe('lowestFavoriteCents', () => {
  it('leaves out the old prices and the missing ones', () => {
    expect(
      lowestFavoriteCents([
        { price: 1.2, old: true },
        { price: null, old: false },
        { price: 1.75, old: false },
        { price: 1.69, old: false },
      ]),
    ).toBe(169);
    expect(lowestFavoriteCents([{ price: 1.2, old: true }])).toBeNull();
  });
});
