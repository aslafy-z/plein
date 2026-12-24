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
  /** Labelled past the cap and over dots, as long as no better label hides it
      (favorites) */
  favorite?: boolean;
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

/** Share of a favorite's label another one may cover: about its tip, the price
    stays readable */
const FAVORITE_COVERED = 0.25;

/** Share of `a` that `b` covers */
const covered = (a: Box, b: Box) =>
  (Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) *
    Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top))) /
  ((a.right - a.left) * (a.bottom - a.top));

/**
 * The ids to label among `spots`, given best first: each one gets its label
 * unless it would cover the label or the dot of a better one, or, for a
 * favorite, be hidden by a better label.
 */
export function placeLabels(spots: readonly PinSpot[], max: number): Set<string> {
  const labelled = new Set<string>();
  const taken: Box[] = [];
  const labels: Box[] = [];
  for (const s of spots) {
    const label: Box = {
      left: s.x - s.width / 2 - LABEL_MARGIN_PX,
      right: s.x + s.width / 2 + LABEL_MARGIN_PX,
      top: s.y - s.height - LABEL_MARGIN_PX,
      bottom: s.y + LABEL_MARGIN_PX,
    };
    const fits = s.favorite
      ? !labels.some((l) => covered(label, l) > FAVORITE_COVERED)
      : labelled.size < max && !taken.some((t) => overlap(label, t));
    if (s.always || fits) {
      labelled.add(s.id);
      labels.push(label);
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
