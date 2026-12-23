/** Share picto: one point linked to two others */
export default function ShareIcon({ color, size = 18 }: { color: string; size?: number }) {
  return (
    // Two of the three points are on the right: centred on its outline, the
    // picto looks off to that side
    <svg viewBox="0.8 0 16 16" width={size} height={size} aria-hidden>
      {/* Color via style: a var() token resolves in CSS, not in an attribute */}
      <path
        d="M11.9 3.3 4.1 8l7.8 4.7"
        fill="none"
        style={{ stroke: color }}
        strokeWidth={1.5}
        strokeLinejoin="round"
      />
      <g style={{ fill: color }}>
        <circle cx="12" cy="3.2" r="2.2" />
        <circle cx="4" cy="8" r="2.2" />
        <circle cx="12" cy="12.8" r="2.2" />
      </g>
    </svg>
  );
}
