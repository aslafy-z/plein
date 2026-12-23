// The map behind the favorites, in a window: the favorites with their price,
// framed together, and the user. No search area here, so no circle.
import { useEffect, useRef, useState } from 'react';
import L from 'leaflet';
import { C } from '../theme';
import { m } from '../paraglide/messages.js';
import { fmtPrice } from '../lib/format';
import type { FavoriteRow } from '../lib/favoriteRows';
import { useLeafletMap } from '../lib/leafletMap';
import { userViewState, useUserDot } from '../lib/mapUser';
import { setMarkerLabel } from '../lib/markerLabel';
import { pricePinDotHtml, pricePinHtml } from '../lib/pricePin';
import { useApp } from '../state/store';
import LocateIcon from './LocateIcon';
import MapColumn, { MapColumnButton, MapColumnLine } from './MapColumn';

/** Room for a price above the northernmost pin; one favorite alone keeps its
    streets around it */
const FIT = { pad: 70, maxZoom: 15 };

export default function FavoritesMap({
  rows,
  leftInset,
  onOpen,
}: {
  rows: FavoriteRow[];
  /** Width of the panel over the map's left edge */
  leftInset: number;
  onOpen: (row: FavoriteRow) => void;
}) {
  const app = useApp();
  const selectedId = app.screen === 'detail' ? app.detailId : null;
  const layerRef = useRef<L.LayerGroup | null>(null);
  const boundsRef = useRef<L.LatLngBounds | null>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  // The recenter control reports the live view
  const [, setViewTick] = useState(0);

  const shell = useLeafletMap({
    leftInset,
    setup: (map) => {
      map.setView([app.searchPos.lat, app.searchPos.lng], 12);
      layerRef.current = L.layerGroup().addTo(map);
      map.on('moveend zoomend', () => setViewTick((t) => t + 1));
      return () => {
        layerRef.current = null;
      };
    },
    refitBounds: () => (selectedId ? null : boundsRef.current),
    refitPad: FIT.pad,
  });
  const { mapRef, containerRef, userInteractedRef } = shell;

  useUserDot(mapRef, app);

  // The frame follows the set of favorites and the panel, until the reader
  // moves the map. A station page is about its station: the pan below.
  const places = rows
    .map(({ f }) => `${f.id}@${f.lat},${f.lng}`)
    .sort()
    .join('|');
  useEffect(() => {
    boundsRef.current = rows.length
      ? L.latLngBounds(rows.map(({ f }) => [f.lat, f.lng] as [number, number]))
      : null;
    if (!boundsRef.current || selectedId || userInteractedRef.current) return;
    shell.fitBounds(boundsRef.current, FIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [places, leftInset, selectedId]);

  const selected = rows.find(({ f }) => f.id === selectedId)?.f;
  useEffect(() => {
    if (selected) shell.panToVisible(selected);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, leftInset]);

  const pins = rows.map((row) => ({
    row,
    key: [row.f.id, row.f.name, row.listed ?? row.price, row.tier, row.old, row.f.id === selectedId].join('~'),
  }));
  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return;
    layer.clearLayers();
    for (const { row } of pins) {
      const { f, tier, old } = row;
      const price = row.listed ?? row.price;
      const focused = f.id === selectedId;
      const html =
        price == null ? pricePinDotHtml(tier) : pricePinHtml(fmtPrice(price), { tier, focused, old });
      const marker = L.marker([f.lat, f.lng], {
        icon: L.divIcon({ className: '', html, iconSize: [0, 0], iconAnchor: [0, 0] }),
        zIndexOffset: focused ? 2000 : tier === 'deal' ? 500 : 0,
      });
      marker.on('click', () => onOpenRef.current(row));
      setMarkerLabel(
        marker,
        price == null ? f.name : m.map_pin_label({ name: f.name, price: fmtPrice(price) }),
        { id: f.id, name: f.name, price: price == null ? undefined : `${fmtPrice(price)} €` },
      );
      marker.addTo(layer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pins.map((p) => p.key).join('|'), app.locale]);

  const recenterOnUser = () => {
    app.requestGeolocation();
    if (!app.hasKnownPos) return;
    // The view is the reader's from here on
    userInteractedRef.current = true;
    shell.panToVisible(app.userPos);
  };
  const userView =
    mapRef.current && app.hasKnownPos
      ? userViewState(mapRef.current, app.userPos, leftInset, 0)
      : { onScreen: false, centered: false };
  const locating = app.geoLocating;

  return (
    <div style={{ position: 'absolute', inset: 0, background: C.mapBg }}>
      <div ref={containerRef} style={{ position: 'absolute', inset: 0 }} />
      <MapColumn>
        <MapColumnButton label={m.map_zoom_in()} onClick={() => mapRef.current?.zoomIn()}>
          +
        </MapColumnButton>
        <MapColumnLine />
        <MapColumnButton label={m.map_zoom_out()} onClick={() => mapRef.current?.zoomOut()}>
          −
        </MapColumnButton>
        <MapColumnLine />
        <MapColumnButton
          label={locating ? m.map_locating() : m.map_recenter_aria()}
          title={locating ? m.map_locating() : m.map_my_position()}
          active={userView.onScreen}
          onClick={recenterOnUser}
          aria-busy={locating}
        >
          <LocateIcon
            color={locating ? C.mut : userView.onScreen ? C.accent : C.ink}
            dot={userView.centered}
            size={19}
            spinning={locating}
          />
        </MapColumnButton>
      </MapColumn>
    </div>
  );
}
