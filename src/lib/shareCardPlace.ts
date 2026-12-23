// Where the share card stands: on the map, level with the button that opened
// it, its arrow pointing at the button.
import { PANEL_GAP } from './layout';

export const SHARE_CARD_WIDTH = 224;
/** From the panel, or from the button when it is on the map itself */
const AWAY_PX = 14;
/** How far down the card its arrow is, where the window leaves the choice */
const ARROW_PX = 59;
/** The arrow keeps clear of the rounded corners */
const CORNER_PX = 24;

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface ShareCardPlace {
  left: number;
  top: number;
  /** The edge the arrow is on, and how far down it */
  arrow: { side: 'left' | 'right'; top: number };
}

export function shareCardPlace(
  button: Box,
  /** The panel the button is in, null for a button on the map */
  panel: Box | null,
  cardHeight: number,
  windowHeight: number,
): ShareCardPlace {
  const middle = (button.top + button.bottom) / 2;
  const lowest = windowHeight - PANEL_GAP - cardHeight;
  const top = Math.max(PANEL_GAP, Math.min(middle - ARROW_PX, lowest));
  const arrowTop = Math.max(CORNER_PX, Math.min(middle - top, cardHeight - CORNER_PX));
  return panel
    ? { left: panel.right + AWAY_PX, top, arrow: { side: 'left', top: arrowTop } }
    : {
        left: button.left - AWAY_PX - SHARE_CARD_WIDTH,
        top,
        arrow: { side: 'right', top: arrowTop },
      };
}
