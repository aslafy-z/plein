// Where a phone's list was when one of its rows opened a station page. The
// page replaces the whole screen, so the open sheet and its scroll have to
// outlive that screen for Back to land on them.

type List = 'zone' | 'trip' | 'favorites';

let place: { list: List; scrollTop: number } | null = null;

export const keepListPlace = (list: List, scrollTop: number): void => void (place = { list, scrollTop });
export const listPlace = (list: List) => (place?.list === list ? place : null);
export const forgetListPlace = (): void => void (place = null);
