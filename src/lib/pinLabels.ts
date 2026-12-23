// Which stations of the map wear their price. A label that would hide a
// better station is worth less than that station: it stays a dot.

export interface PinSpot {
  id: string;
  /** Where the pin points, in pixels */
  x: number;
  y: number;
  /** Size of the label standing on that point */
  width: number;
  height: number;
  /** Labelled whatever it covers (selected, recommended) */
  always?: boolean;
}

interface Box {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

const LABEL_MARGIN_PX = 2;
const DOT_RADIUS_PX = 7;

const overlap = (a: Box, b: Box) =>
  a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

/**
 * The ids to label among `spots`, given best first: each one gets its label
 * unless it would cover the label or the dot of a better one.
 */
export function placeLabels(spots: readonly PinSpot[], max: number): Set<string> {
  const labelled = new Set<string>();
  const taken: Box[] = [];
  for (const s of spots) {
    const label: Box = {
      left: s.x - s.width / 2 - LABEL_MARGIN_PX,
      right: s.x + s.width / 2 + LABEL_MARGIN_PX,
      top: s.y - s.height - LABEL_MARGIN_PX,
      bottom: s.y + LABEL_MARGIN_PX,
    };
    if (s.always || (labelled.size < max && !taken.some((t) => overlap(label, t)))) {
      labelled.add(s.id);
      taken.push(label);
    } else {
      taken.push({
        left: s.x - DOT_RADIUS_PX,
        right: s.x + DOT_RADIUS_PX,
        top: s.y - DOT_RADIUS_PX,
        bottom: s.y + DOT_RADIUS_PX,
      });
    }
  }
  return labelled;
}
