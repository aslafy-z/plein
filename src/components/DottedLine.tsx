import { Children, type CSSProperties, type ReactNode } from 'react';

/**
 * Short facts on one line, a dot between them, wrapping where they must.
 * Each item carries the dot BEFORE it, in a gutter that sticks out of the
 * line's left edge: the first item of every row has its dot cut off there, so
 * no row starts or ends with one. `gap` is the room between two items, the dot
 * in its middle.
 */
export default function DottedLine({
  children,
  gap = 24,
  style,
}: {
  children: ReactNode;
  gap?: number;
  style?: CSSProperties;
}) {
  return (
    // 4 px of slack around, for the focus ring of a button among the items
    <div style={{ ...style, clipPath: 'inset(-4px)' }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', marginLeft: -gap, rowGap: 2 }}>
        {Children.toArray(children).map((item, i) => (
          <span key={i} style={{ position: 'relative', paddingLeft: gap }}>
            <span
              aria-hidden
              style={{ position: 'absolute', left: 0, width: gap, textAlign: 'center' }}
            >
              ·
            </span>
            {item}
          </span>
        ))}
      </div>
    </div>
  );
}
