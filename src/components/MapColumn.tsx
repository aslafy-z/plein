import type { ButtonHTMLAttributes, ReactNode, RefObject } from 'react';
import type { Map } from 'leaflet';
import { m } from '../paraglide/messages.js';
import { useSideways } from '../lib/layout';
import { BUTTON_RADIUS, C, TYPE, pillGlass } from '../theme';

/** A window's map controls: one glass column in the bottom right corner, for
    what a mouse has no gesture for */
export default function MapColumn({
  children,
  columnRef,
}: {
  children: ReactNode;
  columnRef?: RefObject<HTMLDivElement>;
}) {
  return (
    <div
      ref={columnRef}
      style={{
        position: 'absolute',
        right: 'calc(14px + env(safe-area-inset-right, 0px))',
        bottom: 26,
        width: 44,
        borderRadius: BUTTON_RADIUS,
        ...pillGlass,
        boxShadow: `inset 0 1px 0 ${C.glassEdge}, 0 6px 18px ${C.shadow45}`,
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        zIndex: 1000,
      }}
    >
      {children}
    </div>
  );
}

export const MapColumnLine = () => <div style={{ height: 1, background: C.divider }} />;

export function MapColumnButton({
  label,
  title = label,
  active = false,
  ...button
}: ButtonHTMLAttributes<HTMLButtonElement> & { label: string; active?: boolean }) {
  return (
    <button
      className="press"
      aria-label={label}
      title={title}
      style={{
        height: 42,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        color: C.ink,
        fontSize: TYPE.title,
        fontWeight: 600,
        background: active ? C.accentSoft : 'transparent',
      }}
      {...button}
    />
  );
}

/** The two zoom buttons, at the head of every column. A phone held sideways
    has fingers for it, and no height to spare. */
export function MapColumnZoom({ mapRef }: { mapRef: RefObject<Map | null> }) {
  if (useSideways()) return null;
  return (
    <>
      <MapColumnButton label={m.map_zoom_in()} onClick={() => mapRef.current?.zoomIn()}>
        +
      </MapColumnButton>
      <MapColumnLine />
      <MapColumnButton label={m.map_zoom_out()} onClick={() => mapRef.current?.zoomOut()}>
        −
      </MapColumnButton>
      <MapColumnLine />
    </>
  );
}
