'use client';

import { useEffect, useState } from 'react';

/** After this long a busy action says so: expo Wi-Fi is slow, and a frozen label reads as broken. */
export const SLOW_AFTER_MS = 3000;

export const SLOW_NOTE = 'Taking longer than usual on this network… still working';

/** True once `busy` has stayed true for `after` ms; resets the moment it ends. */
export function useSlowStatus(busy: boolean, after = SLOW_AFTER_MS): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!busy) {
      setSlow(false);
      return;
    }
    const t = setTimeout(() => setSlow(true), after);
    return () => clearTimeout(t);
  }, [busy, after]);
  return slow;
}

/**
 * The text a busy button or status line shows: the exact step ("Checking GST filing history…"), and after 3 s the
 * reassurance that it is still going. Pass `idle` for the resting label.
 */
export function useBusyLabel(busy: boolean, step: string, idle: string): string {
  const slow = useSlowStatus(busy);
  if (!busy) return idle;
  return slow ? `${step.replace(/…$/, '')}: ${SLOW_NOTE.toLowerCase()}` : step;
}

/** Phase text for multi-file uploads: "Preparing photo 2 of 4…", "Uploading (62%)…", "Saving…". */
export type UploadPhase = { kind: 'idle' } | { kind: 'preparing'; index: number; total: number; noun?: string } | { kind: 'uploading'; percent: number; index?: number; total?: number } | { kind: 'saving' };

export function uploadPhaseLabel(p: UploadPhase): string | null {
  switch (p.kind) {
    case 'idle':
      return null;
    case 'preparing':
      return p.total > 1 ? `Preparing ${p.noun ?? 'photo'} ${p.index} of ${p.total}…` : `Preparing ${p.noun ?? 'photo'}…`;
    case 'uploading':
      return p.total && p.total > 1 ? `Uploading ${p.index} of ${p.total} (${Math.round(p.percent)}%)…` : `Uploading (${Math.round(p.percent)}%)…`;
    case 'saving':
      return 'Saving…';
  }
}

/**
 * Run a promise with a time limit. On timeout the caller gets `{ timedOut: true }` and can offer Retry (never auto-retry a
 * write: the server may still finish it). The underlying request is not cancelled.
 */
export async function withTimeout<T>(p: Promise<T>, ms: number): Promise<{ timedOut: false; value: T } | { timedOut: true }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<{ timedOut: true }>((resolve) => {
    timer = setTimeout(() => resolve({ timedOut: true }), ms);
  });
  try {
    return await Promise.race([p.then((value) => ({ timedOut: false as const, value })), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
