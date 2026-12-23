import { describe, expect, it } from 'vitest';
import { shareCardPlace } from './shareCardPlace';

const box = (left: number, top: number, w = 34, h = 34) => ({ left, top, right: left + w, bottom: top + h });
const panel = box(96, 12, 772, 876);

describe('shareCardPlace', () => {
  it('stands beside the panel, level with the button', () => {
    expect(shareCardPlace(box(334, 134), panel, 274, 900)).toEqual({
      left: 882,
      top: 92,
      arrow: { side: 'left', top: 59 },
    });
  });

  it('stays in the window, its arrow still on the button', () => {
    expect(shareCardPlace(box(734, 24), panel, 274, 900)).toMatchObject({ top: 12, arrow: { top: 29 } });
    const low = shareCardPlace(box(1383, 788, 44, 42), null, 274, 900);
    expect(low).toEqual({ left: 1145, top: 614, arrow: { side: 'right', top: 195 } });
  });

  it('keeps the arrow off the rounded corners', () => {
    expect(shareCardPlace(box(300, 860), panel, 274, 900).arrow.top).toBe(250);
  });
});
