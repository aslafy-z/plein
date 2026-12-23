import { useEffect, useState } from 'react';
import { watchForUpdate } from '../lib/appUpdate';
import { m } from '../paraglide/messages.js';
import { C } from '../theme';

/**
 * Offers a reload once a newer build is deployed. The reload is never automatic:
 * it would drop an in-progress route or search under the user's thumb.
 *
 * The same bar says that a part of the app did not load (`partFailed`). A
 * newer build is the usual reason, its deploy having removed the old files,
 * and is then what the bar names.
 */
export default function UpdatePrompt({ partFailed }: { partFailed: boolean }) {
  const [outdated, setOutdated] = useState(false);

  useEffect(() => watchForUpdate(() => setOutdated(true)), []);

  // The live region is mounted from the start and only its content arrives
  // with the update: a region inserted together with its text is not
  // announced by several screen readers. Empty, it takes no room in the column.
  return (
    <div
      role="status"
      className={outdated || partFailed ? 'app-bar' : undefined}
      style={{ flexShrink: 0, zIndex: 40 }}
    >
      {outdated ? (
        <ReloadBar message={m.update_available()} />
      ) : (
        partFailed && <ReloadBar message={m.update_part_failed()} />
      )}
    </div>
  );
}

function ReloadBar({ message }: { message: string }) {
  return (
    <div
      style={{
        background: C.accentSoft,
        borderBottom: `1px solid ${C.accentBorder}`,
        color: C.ink,
        fontSize: 12,
        fontWeight: 600,
        padding: 'calc(8px + var(--safe-top)) 14px 8px',
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        flexShrink: 0,
        zIndex: 40,
      }}
    >
      <span style={{ flex: 1 }}>{message}</span>
      <button
        onClick={() => location.reload()}
        style={{ color: C.accent, fontWeight: 800, fontSize: 12, cursor: 'pointer' }}
      >
        {m.update_reload()}
      </button>
    </div>
  );
}
