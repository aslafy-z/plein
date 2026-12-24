/** Back picto, on the same grid and stroke as CrossIcon */
export default function BackIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden>
      {/* Color via style: a var() token resolves in CSS, not in an attribute */}
      <g fill="none" style={{ stroke: color }} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
        <path d="M13 8 H3.2" />
        <path d="M7.4 3.6 L3 8 L7.4 12.4" />
      </g>
    </svg>
  );
}
