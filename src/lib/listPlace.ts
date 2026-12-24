// Where a phone's sheet was when one of its rows opened a station page. The
// page replaces the whole screen, so the open sheet and its scroll have to
// outlive that screen for Back to land on them.

type Sheet = 'zone' | 'trip';

let place: { sheet: Sheet; scrollTop: number } | null = null;

export const keepListPlace = (sheet: Sheet, scrollTop: number): void => void (place = { sheet, scrollTop });
export const listPlace = (sheet: Sheet) => (place?.sheet === sheet ? place : null);
export const forgetListPlace = (): void => void (place = null);
