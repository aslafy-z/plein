// The user on a map whose subject is something else (the trip, the
// favorites): the dot, and what the recenter control says about it.
import { useEffect, useRef, type MutableRefObject } from 'react';
import L from 'leaflet';
import type { AppStore } from '../state/store';
import type { GeoPoint } from './geo';
import { USER_DOT_CLASS, USER_DOT_SIZE, userDotHtml } from './userDot';

/** How close to the visible center the user's dot counts as « the view IS on
    me » — the pixel answer to the map tab's 0.5 km `searchedAway` */
const CENTERED_ON_USER_PX = 32;

/**
 * What the recenter control reports about the user's dot, against the VISIBLE
 * map — the stage minus the floating panel (desktop), the bottom sheet and
 * the fields at the top (phone): a dot hidden behind the sheet is not on screen, whatever
 * `map.getBounds()` says. `onScreen` counts the halo's own radius, so a dot
 * half cut by an edge reads as away rather than as here.
 */
export function userViewState(
  map: L.Map,
  pos: GeoPoint,
  leftInset: number,
  bottomInset: number,
  topInset: number,
): { onScreen: boolean; centered: boolean } {
  const p = map.latLngToContainerPoint([pos.lat, pos.lng]);
  const size = map.getSize();
  const r = USER_DOT_SIZE / 2;
  const mid = L.point((size.x + leftInset) / 2, (size.y + topInset - bottomInset) / 2);
  return {
    onScreen:
      p.x - r >= leftInset &&
      p.x + r <= size.x &&
      p.y - r >= topInset &&
      p.y + r <= size.y - bottomInset,
    centered: p.distanceTo(mid) <= CENTERED_ON_USER_PX,
  };
}

/**
 * The « you are here » dot, straight on the map and under everything else.
 * Drawn only where geolocation actually put the user: until a fix lands
 * `userPos` is the area the app fell back to.
 */
export function useUserDot(
  mapRef: MutableRefObject<L.Map | null>,
  { userPos, hasKnownPos }: Pick<AppStore, 'userPos' | 'hasKnownPos'>,
): void {
  const dotRef = useRef<{ marker: L.Marker; map: L.Map } | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    // A dot of a map that is gone went with it
    if (dotRef.current && dotRef.current.map !== map) dotRef.current = null;
    if (!hasKnownPos) {
      dotRef.current?.marker.remove();
      dotRef.current = null;
      return;
    }
    if (dotRef.current) {
      dotRef.current.marker.setLatLng([userPos.lat, userPos.lng]);
      return;
    }
    const marker = L.marker([userPos.lat, userPos.lng], {
      icon: L.divIcon({
        className: USER_DOT_CLASS,
        html: userDotHtml(),
        iconSize: [USER_DOT_SIZE, USER_DOT_SIZE],
        iconAnchor: [USER_DOT_SIZE / 2, USER_DOT_SIZE / 2],
      }),
      interactive: false,
      keyboard: false,
      zIndexOffset: -1000,
    }).addTo(map);
    dotRef.current = { marker, map };
  }, [mapRef, userPos, hasKnownPos]);
}
