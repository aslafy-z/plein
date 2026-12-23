// Where the phone's station list was when one of its rows opened a station
// page. The page replaces the whole map screen, so the open sheet and its
// scroll have to outlive that screen for Back to land on them.

let place: { scrollTop: number } | null = null;

export const keepListPlace = (scrollTop: number): void => void (place = { scrollTop });
export const listPlace = () => place;
export const forgetListPlace = (): void => void (place = null);
