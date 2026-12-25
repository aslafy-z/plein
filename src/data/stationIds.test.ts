import { describe, it, expect } from 'vitest';
import { isCorsican, stationCountry, normalizeStationId, priceReportUrl } from './stationIds';

describe('stationCountry', () => {
  it('reads the country off the prefix', () => {
    expect(stationCountry('fr-31000009')).toBe('fr');
    expect(stationCountry('es-1234')).toBe('es');
    expect(stationCountry('ad-42')).toBe('ad');
  });

  it('leaves ids outside the scheme unattributed', () => {
    // Demo ids ('su', 'r-a62') are not country-issued
    expect(stationCountry('su')).toBeNull();
    expect(stationCountry('r-a62')).toBeNull();
    expect(stationCountry('ad')).toBeNull();
  });
});

describe('isCorsican', () => {
  it('reads the postal code at the head of a French id', () => {
    expect(isCorsican('fr-20137007')).toBe(true);
    // Laon, 02000
    expect(isCorsican('fr-2000005')).toBe(false);
    expect(isCorsican('fr-31200001')).toBe(false);
    expect(isCorsican('es-20137007')).toBe(false);
  });
});

describe('normalizeStationId', () => {
  it('prefixes the bare French ids of persisted favorites and old bookmarks', () => {
    expect(normalizeStationId('31000009')).toBe('fr-31000009');
    // Records without an id fell back to « lat,lng »
    expect(normalizeStationId('43.60000,1.44000')).toBe('fr-43.60000,1.44000');
  });

  it('leaves already-prefixed and demo ids alone', () => {
    expect(normalizeStationId('fr-31000009')).toBe('fr-31000009');
    expect(normalizeStationId('es-1234')).toBe('es-1234');
    expect(normalizeStationId('ad-42')).toBe('ad-42');
    expect(normalizeStationId('su')).toBe('su');
    expect(normalizeStationId('r-a62')).toBe('r-a62');
  });

  it('maps the 3-letter prefixes of older builds onto the 2-letter scheme', () => {
    expect(normalizeStationId('fra-31000009')).toBe('fr-31000009');
    expect(normalizeStationId('fra-43.60000,1.44000')).toBe('fr-43.60000,1.44000');
    expect(normalizeStationId('esp-1234')).toBe('es-1234');
    expect(normalizeStationId('and-42')).toBe('ad-42');
    expect(normalizeStationId('prt-67360')).toBe('pt-67360');
  });
});

describe('priceReportUrl', () => {
  it('names the official page of a French station', () => {
    expect(priceReportUrl('fr-31200009')).toBe('https://www.prix-carburants.gouv.fr/station/31200009');
  });

  it('has none for the others, nor for a station without an official id', () => {
    for (const id of ['es-1234', 'ad-42', 'pt-67360', 'su', 'fr-43.60000,1.44000']) {
      expect(priceReportUrl(id)).toBeNull();
    }
  });
});
