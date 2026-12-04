'use client';

import { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

/** "Offline" while the device has no network, "Back online" for 3 seconds after. Nothing otherwise. No data is cached. */
export function ConnectionBadge() {
  const [state, setState] = useState<'online' | 'offline' | 'back'>('online');

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const down = () => {
      clearTimeout(timer);
      setState('offline');
    };
    const up = () => {
      setState((s) => (s === 'offline' ? 'back' : s));
      clearTimeout(timer);
      timer = setTimeout(() => setState('online'), 3000);
    };
    if (!navigator.onLine) down();
    window.addEventListener('offline', down);
    window.addEventListener('online', up);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('offline', down);
      window.removeEventListener('online', up);
    };
  }, []);

  return (
    <span role="status" className="flex shrink-0">
      {state === 'online' ? null : (
        <span className={cn('inline-flex h-7 items-center rounded-full border px-3 text-xs font-semibold whitespace-nowrap', state === 'offline' ? 'border-danger/30 bg-danger/10 text-danger' : 'border-ok/30 bg-ok/[0.08] text-ok')}>
          {state === 'offline' ? 'Offline' : 'Back online'}
        </span>
      )}
    </span>
  );
}

/**
 * Slim, non-blocking strip at the top of the page while the device is offline. Whatever is on screen stays visible (nothing is
 * cached by the service worker, so nothing new can load); it says what still works and what waits for Wi-Fi.
 * "Check connection" pings a tiny uncached app file; the browser's own online event also clears it.
 */
export function OfflineStrip() {
  const [offline, setOffline] = useState(false);
  const [checking, setChecking] = useState(false);
  const [still, setStill] = useState(false);

  useEffect(() => {
    const down = () => setOffline(true);
    const up = () => {
      setOffline(false);
      setStill(false);
    };
    if (!navigator.onLine) down();
    window.addEventListener('offline', down);
    window.addEventListener('online', up);
    return () => {
      window.removeEventListener('offline', down);
      window.removeEventListener('online', up);
    };
  }, []);

  async function check() {
    setChecking(true);
    setStill(false);
    try {
      // The manifest route is never written to the service worker cache, so a reply means the network is back.
      const res = await fetch(`/manifest.webmanifest?ping=${Date.now()}`, { method: 'HEAD', cache: 'no-store' });
      if (res.ok) {
        setOffline(false);
        return;
      }
      setStill(true);
    } catch {
      setStill(true);
    } finally {
      setChecking(false);
    }
  }

  if (!offline) return null;
  return (
    <div role="status" className="mb-5 flex flex-col gap-3 rounded-card border border-gold/40 bg-gold-soft/60 p-3.5 text-sm text-ink sm:flex-row sm:items-center">
      <p className="min-w-0 flex-1 text-pretty">
        <span className="font-semibold">You’re offline.</span> Photos and details already on screen stay visible; saving drafts, searching and payments will resume when Wi-Fi returns.
        {still ? <span className="mt-1 block text-[13px] text-ink-2">Still no connection. Check the Wi-Fi, then try again.</span> : null}
      </p>
      <button
        type="button"
        onClick={() => void check()}
        disabled={checking}
        className="press inline-flex h-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:bg-tint disabled:opacity-60"
      >
        {checking ? 'Checking…' : 'Check connection'}
      </button>
    </div>
  );
}
