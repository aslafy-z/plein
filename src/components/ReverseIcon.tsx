/** Two opposite arrows, along the line the two ends of the trip are on */
export default function ReverseIcon({ color, vertical }: { color: string; vertical: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      width={16}
      height={16}
      aria-hidden
      style={vertical ? { transform: 'rotate(90deg)' } : undefined}
    >
      <path
        d="M2 5h11M10 2l3 3-3 3M14 11H3M6 8l-3 3 3 3"
        fill="none"
        style={{ stroke: color }}
        strokeWidth={1.6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
