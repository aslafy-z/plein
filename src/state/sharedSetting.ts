// A value of the settings blob that several tabs edit: the favorites, the place
// history, the loyalty discounts. An edit goes to the value as it is STORED, so
// that a tab never writes its own older copy over what another one added.
import { useCallback, useEffect, useRef, useState } from 'react';
import { loadPersisted, onPersistedChange, savePersisted, type PersistedSettings } from './persist';

type SharedKey = 'favorites' | 'searchHistory' | 'brandDiscounts';
type Edit<V> = (stored: V) => V;

/** What a key reads as before anything is saved under it */
const EMPTY: Pick<PersistedSettings, SharedKey> = {
  favorites: [],
  searchHistory: [],
  brandDiscounts: {},
};

export function useSharedSetting<K extends SharedKey>(
  key: K,
  initial: PersistedSettings[K],
): [PersistedSettings[K], (edit: Edit<PersistedSettings[K]>) => void] {
  type Value = PersistedSettings[K];
  const [value, setValue] = useState<Value>(initial);
  const current = useRef(value);
  // The browser refuses to store: the value then lives in this tab alone
  const unsaved = useRef(false);

  const show = useCallback((next: Value) => {
    current.current = next;
    setValue(next);
  }, []);

  const change = useCallback(
    (edit: Edit<Value>) => {
      const next = edit(unsaved.current ? current.current : readStored(key));
      unsaved.current = !savePersisted({ [key]: next } as Partial<PersistedSettings>);
      show(next);
    },
    [key, show],
  );

  useEffect(
    () =>
      onPersistedChange(() => {
        const stored = readStored(key);
        // Every setting another tab saves comes through here
        if (JSON.stringify(stored) !== JSON.stringify(current.current)) show(stored);
      }),
    [key, show],
  );

  return [value, change];
}

function readStored<K extends SharedKey>(key: K): PersistedSettings[K] {
  return (loadPersisted()[key] ?? EMPTY[key]) as PersistedSettings[K];
}
