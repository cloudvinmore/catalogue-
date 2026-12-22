'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { usePathname } from 'next/navigation';
import { Lock } from 'lucide-react';
import { lockSession } from '@/app/login/actions';
import { Button } from '@/components/ui/button';
import { flushDrafts } from '@/components/draft-keeper';
import { clearRecentlyViewed } from '@/lib/recently-viewed-storage';
import { clearShortlist } from '@/lib/shortlist-storage';
import { activityKey, IDLE_MS, IDLE_WARN_MS, isIdleExempt, type LockReason } from '@/lib/idle';

/**
 * Locks the screen after 30 minutes without a touch, click, key or scroll (shared showroom tablets). A countdown shows for the
 * last minute. Paused on /admin/*. Timers are throttled while a tablet sleeps, so the elapsed time is also checked the moment
 * the screen returns and before any new touch is counted as activity.
 *
 * The 5-minute showroom showcase lives in IdleShowcase (`src/components/idle-showcase.tsx`) and keeps this 30-minute security clock untouched.
 */
export function IdleLock({ userId }: { userId: string }) {
  const pathname = usePathname();
  const path = useRef(pathname);
  const locking = useRef(false);
  const [left, setLeft] = useState<number | null>(null);
  const key = activityKey(userId); // cleared by the sign-in doors (LockedNote)

  const lock = useCallback(async (reason: LockReason = 'idle') => {
    if (locking.current) return;
    locking.current = true;
    flushDrafts(); // forms write their latest values first (same person gets them back after signing in)
    sessionStorage.removeItem(key);
    try {
      const { redirect } = await lockSession(window.location.pathname + window.location.search, reason);
      clearShortlist(); // the next person starts with an empty shortlist
      clearRecentlyViewed();
      window.location.assign(redirect);
    } catch {
      locking.current = false; // offline: try again on the next tick
      sessionStorage.setItem(key, '0');
    }
  }, [key]);

  /** Returns true when the time is already up (and starts locking). */
  const check = useCallback(() => {
    const stored = sessionStorage.getItem(key);
    if (stored === null) {
      sessionStorage.setItem(key, String(Date.now()));
      return false;
    }
    if (isIdleExempt(path.current)) {
      setLeft(null);
      return false;
    }
    const remaining = IDLE_MS - (Date.now() - Number(stored));
    if (remaining <= 0) {
      void lock();
      return true;
    }
    setLeft(remaining <= IDLE_WARN_MS ? Math.ceil(remaining / 1000) : null);
    return false;
  }, [key, lock]);

  const touch = useCallback((e?: Event) => {
    // A press on "Sign out now" must not count as "stay": the countdown would vanish before the click lands.
    // A tap that wakes the idle showcase is not use either: only what happens on the screen after it counts.
    if (e?.target instanceof Element && e.target.closest('[data-idle-keep], [data-showcase]')) return;
    if (locking.current || check()) return;
    sessionStorage.setItem(key, String(Date.now()));
    setLeft(null);
  }, [check, key]);

  // A page change is use: this also covers coming back out of /admin, where the clock was paused.
  useEffect(() => {
    if (path.current === pathname || pathname === '/kiosk') return; // opening the kiosk is not use (the idle showcase changes no route)
    path.current = pathname;
    sessionStorage.setItem(key, String(Date.now()));
    setLeft(null);
  }, [pathname, key]);

  useEffect(() => {
    const tick = () => {
      check();
    };
    check();
    const timer = setInterval(tick, 1000);
    const visible = () => {
      if (document.visibilityState === 'visible') touch();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    for (const name of events) window.addEventListener(name, touch, { passive: true, capture: true });
    document.addEventListener('visibilitychange', visible);
    const now = () => void lock('manual');
    window.addEventListener('indfurn:lock', now);
    return () => {
      window.removeEventListener('indfurn:lock', now);
      clearInterval(timer);
      for (const name of events) window.removeEventListener(name, touch, { capture: true });
      document.removeEventListener('visibilitychange', visible);
    };
  }, [check, touch, lock]);

  if (left === null) return null;
  return (
    <div role="alert" data-idle-warning className="fixed inset-x-4 top-4 z-[60] mx-auto flex max-w-sm flex-col gap-3 rounded-card border border-gold/40 bg-surface p-4 shadow-float">
      <p className="flex items-start gap-2.5 text-sm font-semibold text-ink">
        <Lock className="mt-0.5 size-4 shrink-0 text-gold-ink" aria-hidden />
        {/* Read out once: a countdown announced every second would talk over everything. */}
        <span className="sr-only">You will be signed out shortly. Tap to stay signed in.</span>
        <span aria-hidden>
          Signing out in <span className="tabular-nums">{left}</span> s. Tap to stay signed in.
        </span>
      </p>
      <div className="flex gap-2">
        {/* Any tap already counts as activity; the button is the obvious place to put it. */}
        <Button className="flex-1">Stay signed in</Button>
        <Button variant="outline" data-idle-keep onClick={() => void lock('manual')}>
          Sign out now
        </Button>
      </div>
    </div>
  );
}
