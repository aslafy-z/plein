// When the vector map has failed to draw a view.

export interface TileTally {
  /** Tiles drawn since the map opened */
  loaded: number;
  /** Tile errors since the map opened */
  errored: number;
  /** Visible tiles still to answer */
  pending: boolean;
}

/**
 * True once nothing of the view can come any more. A refused request answers
 * before a tile read from the cache: offline, the missing edges of a view are
 * heard first, and say nothing about the tiles that are held.
 */
export function tilesFailed({ loaded, errored, pending }: TileTally): boolean {
  return loaded === 0 && errored >= 2 && !pending;
}
