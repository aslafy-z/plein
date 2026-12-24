import { describe, expect, it } from 'vitest';
import { localDateTime, nextFullHour, parseDeparture } from './departure';

const NOW = new Date(2026, 11, 24, 23, 10).getTime();

describe('parseDeparture', () => {
  it('reads what localDateTime writes', () => {
    const at = new Date(2026, 11, 26, 8, 0).getTime();
    expect(localDateTime(at)).toBe('2026-12-26T08:00');
    expect(parseDeparture('2026-12-26T08:00', NOW)).toBe(at);
  });

  it.each([
    ['nothing', null],
    ['an empty field', ''],
    ['words', 'tomorrow'],
    ['a day alone', '2026-12-26'],
    ['a day that does not exist', '2027-02-30T08:00'],
    ['another zone', '2026-12-26T08:00Z'],
    ['the current minute', '2026-12-24T23:10'],
    ['a time gone by', '2026-12-24T08:00'],
    ['more than a week ahead', '2026-12-31T23:15'],
  ])('takes %s for no departure', (_, text) => {
    expect(parseDeparture(text, NOW)).toBeNull();
  });

  it('goes a week ahead', () => {
    expect(parseDeparture('2026-12-31T23:10', NOW)).not.toBeNull();
  });
});

it('offers the next full hour first, past midnight too', () => {
  expect(localDateTime(nextFullHour(NOW))).toBe('2026-12-25T00:00');
  expect(localDateTime(nextFullHour(new Date(2026, 11, 24, 8, 0).getTime()))).toBe('2026-12-24T09:00');
});
