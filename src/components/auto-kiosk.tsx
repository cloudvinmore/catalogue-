'use client';

import { useEffect, useRef } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { flushDrafts } from '@/components/draft-keeper';
import {
  AUTO_KIOSK_CHANGE_EVENT,
  AUTO_KIOSK_MS,
  autoKioskOn,
  KIOSK_RETURN_KEY,
} from '@/lib/kiosk-shared';

const EXEMPT_PREFIXES = ['/kiosk', '/login', '/owner/login', '/change-password', '/gate', '/despatch', '/scan', '/admin'] as const;

function isAutoKioskExemptPath(pathname: string): boolean {
  return EXEMPT_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`));
}

function isFocusedFormControl(): boolean {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return el instanceof HTMLElement && el.isContentEditable;
}

function hasOpenOverlay(): boolean {
  return document.querySelector('dialog[open], [role="dialog"], [aria-modal="true"], #global-search-panel, [data-idle-warning]') !== null;
}

function isPaused(pathname: string): boolean {
  if (isAutoKioskExemptPath(pathname)) return true;
  if (document.visibilityState !== 'visible') return true;
  if (!navigator.onLine) return true;
  if (isFocusedFormControl()) return true;
  if (hasOpenOverlay()) return true;
  return false;
}

/**
 * Watches for 5 minutes (300_000 ms) of zero user activity and launches the price-free Showroom Kiosk (/kiosk),
 * saving the current pathname + query so Exit returns staff straight back to where they were.
 *
 * Mounted ONLY for users who hold `view_catalogue` (never `security_staff`). Pauses cleanly while editing forms,
 * viewing modals/sheets, working in `/admin/*`, `/gate`, `/despatch`, `/scan`, `/kiosk`, or when the tab is hidden.
 */
export function AutoKiosk() {
  const pathname = usePathname();
  const router = useRouter();

  const pathRef = useRef(pathname);
  const enabledRef = useRef(true);
  const idleMsRef = useRef(0);
  const lastTickRef = useRef(0);
  const launchedRef = useRef(false);

  // Reset idle counter on route transitions so coming back from /kiosk or /admin starts a fresh 5-minute window.
  useEffect(() => {
    pathRef.current = pathname;
    idleMsRef.current = 0;
    lastTickRef.current = Date.now();
    launchedRef.current = false;
  }, [pathname]);

  useEffect(() => {
    const syncPreference = () => {
      const next = autoKioskOn();
      enabledRef.current = next;
      if (!next) idleMsRef.current = 0;
    };

    const resetIdle = () => {
      idleMsRef.current = 0;
      lastTickRef.current = Date.now();
    };

    const onVisibilityChange = () => {
      lastTickRef.current = Date.now();
    };

    syncPreference();
    lastTickRef.current = Date.now();

    const timer = window.setInterval(() => {
      const now = Date.now();
      const delta = Math.max(0, now - lastTickRef.current);
      lastTickRef.current = now;

      if (!enabledRef.current || launchedRef.current) {
        idleMsRef.current = 0;
        return;
      }

      if (isPaused(pathRef.current)) return;

      idleMsRef.current += Math.min(delta, 5000);
      if (idleMsRef.current < AUTO_KIOSK_MS) return;

      launchedRef.current = true;
      flushDrafts();
      try {
        sessionStorage.setItem(KIOSK_RETURN_KEY, window.location.pathname + window.location.search);
      } catch {
        /* storage blocked */
      }
      router.push('/kiosk');
    }, 1000);

    const activityEvents = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'scroll'] as const;
    for (const name of activityEvents) window.addEventListener(name, resetIdle, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('storage', syncPreference);
    window.addEventListener(AUTO_KIOSK_CHANGE_EVENT, syncPreference);

    return () => {
      window.clearInterval(timer);
      for (const name of activityEvents) window.removeEventListener(name, resetIdle, { capture: true });
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('storage', syncPreference);
      window.removeEventListener(AUTO_KIOSK_CHANGE_EVENT, syncPreference);
    };
  }, [router]);

  return null;
}
