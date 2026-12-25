'use client';

import { useEffect, useRef } from 'react';
import { useRouter } from 'next/navigation';

/** Minimum interval between automatic refreshes so rapid tab switching never hammers the server. */
const REFRESH_COOLDOWN_MS = 10_000;

/**
 * Refreshes the current App Router route when the tab regains focus or visibility.
 * Mounted only on live Promotions catalogue and promo product screens so stock numbers stay fresh across devices.
 */
export function PromoStockRefresher() {
  const router = useRouter();
  const last = useRef(0);

  useEffect(() => {
    const refresh = () => {
      const now = Date.now();
      if (now - last.current < REFRESH_COOLDOWN_MS) return;
      last.current = now;
      router.refresh();
    };
    const onVisibility = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    window.addEventListener('focus', refresh);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', refresh);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [router]);

  return null;
}
