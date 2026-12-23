// The offer to install the app: whether the browser can, and whether the
// reader has already said no to the banner (persisted).
import { useSyncExternalStore } from 'react';
import { installReady, promptInstall, subscribeInstall } from '../lib/installPrompt';
import { loadPersisted, savePersisted } from './persist';

let dismissed: boolean | undefined;
const listeners = new Set<() => void>();

const isDismissed = () => (dismissed ??= loadPersisted().installDismissed ?? false);

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  const unsubscribe = subscribeInstall(cb);
  return () => {
    listeners.delete(cb);
    unsubscribe();
  };
}

/** The browser can install the app: Settings offers it whatever was dismissed */
export function useInstallReady(): boolean {
  return useSyncExternalStore(subscribe, installReady);
}

/** The banner, or its row in the side menu, is due */
export function useInstallBanner(): boolean {
  return useSyncExternalStore(subscribe, () => installReady() && !isDismissed());
}

export function dismissInstallBanner(): void {
  dismissed = true;
  savePersisted({ installDismissed: true });
  for (const cb of listeners) cb();
}

/** Opens the browser's own dialog; a refusal there dismisses the banner too */
export async function askToInstall(): Promise<void> {
  if ((await promptInstall()) === 'dismissed') dismissInstallBanner();
}
