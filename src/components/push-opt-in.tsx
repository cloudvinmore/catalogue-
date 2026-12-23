'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PUSH_SAVED_KEY } from '@/lib/notifications/shared';
import { PUSH_PUBLIC_KEY, pushChosenOff, pushRefused, setPushChosenOff, subscribeThisBrowser } from '@/lib/push-client';
import { cn } from '@/lib/utils';

const DISMISSED = 'indfurn_push_dismissed';

type State = 'hidden' | 'ask' | 'ios';

/**
 * Where alerts are already allowed, saves the subscription again for whoever is signed in, once per tab. The Bell calls it on
 * mount: the card below lives inside the Bell's panel, which most visits never open.
 */
export function resaveSubscription(userId: string) {
  if (!PUSH_PUBLIC_KEY || !window.isSecureContext) return;
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) return;
  // Switched off on this device from /account: stay off until the person turns it on there.
  // A shared showroom tablet the server has already refused: asking again only logs another refusal.
  if (Notification.permission !== 'granted' || pushChosenOff(userId) || pushRefused()) return;
  try {
    if (sessionStorage.getItem(PUSH_SAVED_KEY) === userId) return;
    sessionStorage.setItem(PUSH_SAVED_KEY, userId);
  } catch {
    /* storage blocked: saving twice does no harm */
  }
  void subscribeThisBrowser().catch(() => {});
}

/**
 * The one-tap "Turn on instant alerts" card inside the Bell's panel. Shows only when this browser can ask and has not been
 * asked; once allowed it stays out of the way. On an iPhone in Safari (no push there) it says how to get it instead. "Not now"
 * is remembered on this device.
 */
export function PushOptIn({ userId, note, className }: { userId: string; note: string; className?: string }) {
  const [state, setState] = useState<State>('hidden');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!PUSH_PUBLIC_KEY || !window.isSecureContext) return;
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISSED) === '1';
    } catch {
      /* storage blocked */
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
      if (ios && !installed && !dismissed) setState('ios');
      return;
    }
    if (Notification.permission === 'default') {
      if (!dismissed) setState('ask');
      return;
    }
    // Already allowed: nothing to ask (`resaveSubscription` keeps it saved).
  }, []);

  async function turnOn() {
    setBusy(true);
    setError(null);
    try {
      // First, straight from the tap: browsers only ask in answer to one.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return setState('hidden');
      const problem = await subscribeThisBrowser();
      if (problem) return setError(problem);
      setPushChosenOff(userId, false);
      setState('hidden');
    } catch {
      setError('Unable to enable notifications. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  function dismiss() {
    try {
      localStorage.setItem(DISMISSED, '1');
    } catch {
      /* storage blocked */
    }
    setState('hidden');
  }

  if (state === 'hidden') return null;
  const ios = state === 'ios';
  return (
    <section aria-labelledby="push-h" className={cn('flex flex-col gap-3 rounded-card border border-line-strong bg-surface p-4 shadow-contact sm:flex-row sm:items-center sm:justify-between', className)}>
      <div className="min-w-0">
        <h2 id="push-h" className="text-sm font-bold text-ink">
          {ios ? 'Enable notifications on this iPhone' : 'Enable notifications'}
        </h2>
        <p className="mt-0.5 text-[13px] text-pretty text-muted">
          {ios ? 'In Safari, tap Share, then Add to Home Screen. Open INDFURN from there to enable notifications.' : note}
        </p>
        {error ? (
          <p role="alert" className="mt-1 text-[13px] text-danger">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        {ios ? null : (
          <Button onClick={() => void turnOn()} disabled={busy}>
            {busy ? 'Enabling…' : 'Enable'}
          </Button>
        )}
        <Button variant="ghost" onClick={dismiss} disabled={busy}>
          Later
        </Button>
      </div>
    </section>
  );
}
