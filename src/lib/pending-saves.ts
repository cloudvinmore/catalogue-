'use client';

import { useSyncExternalStore } from 'react';

/*
 * Edits on a draft that have not reached the server yet (a line's 600 ms debounce, a changed note). Create quotation waits
 * for them, so a quotation is never issued with the figures from before the last tap (QA P1-10). Per tab, in memory.
 */
const pending = new Set<string>();
const listeners = new Set<() => void>();

export function setPendingSave(key: string, on: boolean) {
  const had = pending.has(key);
  if (on) pending.add(key);
  else pending.delete(key);
  if (had !== on) for (const l of listeners) l();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

export function useHasPendingSaves(): boolean {
  return useSyncExternalStore(subscribe, () => pending.size > 0, () => false);
}
