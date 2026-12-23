/**
 * Most stations a zone query returns, the nearest first. Above the densest
 * 25 km disc of the countries covered (657 stations around Madrid), so the
 * cheapest station of the zone is among them. It bounds what the selectors and
 * the stored areas hold should a source answer with far more.
 */
export const NEAR_CAP = 1000;
