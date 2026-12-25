import { useRef } from 'react';

interface Props {
  label: string;
  /** The value as it reads on screen, with its unit */
  valueText: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}

/** The one slider of the app, as wide as what holds it. */
export default function Slider({ label, valueText, onChange, ...range }: Props) {
  // A slider takes the value under the finger at the first touch, even when
  // the gesture turns out to scroll the page. The browser then cancels the
  // pointer and leaves that value there.
  const touchedAt = useRef<number | null>(null);
  return (
    <input
      type="range"
      {...range}
      // Its drag must never become the sheet's
      data-sheet-no-drag=""
      onPointerDown={() => {
        touchedAt.current = range.value;
      }}
      onPointerUp={() => {
        touchedAt.current = null;
      }}
      onPointerCancel={() => {
        if (touchedAt.current != null) onChange(touchedAt.current);
        touchedAt.current = null;
      }}
      onChange={(e) => onChange(+e.target.value)}
      aria-label={label}
      aria-valuetext={valueText}
      style={{ width: '100%', cursor: 'pointer' }}
    />
  );
}
