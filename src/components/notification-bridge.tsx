'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { refreshPendingCounts } from '@/components/pending-count';
import { PUSH_MESSAGE } from '@/lib/notifications/shared';

/** Coming back to the app re-reads these screens, if it was away this long. An installed app resumes without reloading. */
const AWAY_MS = 2 * 60_000;
const ALERT_SCREENS = ['/', '/complaints', '/dealer'];

/**
 * Keeps alerts on screen fresh without polling and without Realtime: the service worker says when an alert arrived, and a
 * return after a couple of minutes re-reads Home and the complaint list. Mounted once in each signed-in shell.
 */
export function NotificationBridge() {
  const router = useRouter();
  const pathname = usePathname();
  const path = useRef(pathname);
  path.current = pathname;

  useEffect(() => {
    let hiddenAt = 0;
    const onMessage = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type !== PUSH_MESSAGE) return;
      refreshPendingCounts();
      router.refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt && Date.now() - hiddenAt > AWAY_MS && navigator.onLine && ALERT_SCREENS.includes(path.current)) router.refresh();
      hiddenAt = 0;
    };
    const worker = 'serviceWorker' in navigator ? navigator.serviceWorker : null;
    worker?.addEventListener('message', onMessage);
    worker?.startMessages();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      worker?.removeEventListener('message', onMessage);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [router]);

  return null;
}
