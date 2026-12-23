// A list of the settings blob that several tabs edit: the favorites, the place
// history. An edit goes to the list as it is STORED, so that a tab never writes
// its own older copy over what another one added.
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadPersisted, onPersistedChange, savePersisted, type PersistedSettings } from './persist';

type SharedKey = 'favorites' | 'searchHistory';
type Edit<L> = (stored: L) => L;

export function useSharedList<K extends SharedKey>(
  key: K,
  initial: PersistedSettings[K],
): [PersistedSettings[K], (edit: Edit<PersistedSettings[K]>) => void] {
  type List = PersistedSettings[K];
  const [list, setList] = useState<List>(initial);
  const current = useRef(list);
  // The browser refuses to store: the list then lives in this tab alone
  const unsaved = useRef(false);

  const show = useCallback((next: List) => {
    current.current = next;
    setList(next);
  }, []);

  const change = useCallback(
    (edit: Edit<List>) => {
      const next = edit(unsaved.current ? current.current : readList(key));
      unsaved.current = !savePersisted({ [key]: next } as Partial<PersistedSettings>);
      show(next);
    },
    [key, show],
  );

  useEffect(
    () =>
      onPersistedChange(() => {
        const stored = readList(key);
        // Every setting another tab saves comes through here
        if (JSON.stringify(stored) !== JSON.stringify(current.current)) show(stored);
      }),
    [key, show],
  );

  return [list, change];
}

function readList<K extends SharedKey>(key: K): PersistedSettings[K] {
  return (loadPersisted()[key] ?? []) as PersistedSettings[K];
}
