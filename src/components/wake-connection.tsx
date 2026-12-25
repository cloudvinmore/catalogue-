'use client';

import { useEffect } from 'react';
import { createWaker, WAKE_PATH } from '@/lib/wake';

/**
 * One silent call when a signed-in person returns to the app after a pause, so the database is awake by the time they tap. No
 * timer, nothing shown, no retry, and the answer is never read. Mounted by the two signed-in shells only.
 */
export function WakeConnection() {
  useEffect(() => {
    const waker = createWaker({
      now: Date.now, // keeps counting while a phone sleeps
      online: () => navigator.onLine,
      send: () => void fetch(WAKE_PATH, { cache: 'no-store' }).catch(() => undefined),
    });
    const back = () => {
      if (document.visibilityState === 'visible') waker.back();
    };
    const onVisibility = () => (document.visibilityState === 'hidden' ? waker.left() : waker.back());
    if (document.visibilityState === 'hidden') waker.left(); // opened in a background tab
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('blur', waker.left);
    window.addEventListener('focus', back);
    window.addEventListener('online', back);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('blur', waker.left);
      window.removeEventListener('focus', back);
      window.removeEventListener('online', back);
    };
  }, []);

  return null;
}
