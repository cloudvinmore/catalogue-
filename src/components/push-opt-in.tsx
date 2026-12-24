'use client';

import { useEffect, useState } from 'react';
import { BellOff } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { PUSH_SAVED_KEY } from '@/lib/notifications/shared';
import { PUSH_PUBLIC_KEY, pushChosenOff, pushRefused, setPushChosenOff, subscribeThisBrowser } from '@/lib/push-client';
import { cn } from '@/lib/utils';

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
 * "Alerts are off on this device · Turn on": one slim row, in the Bell's panel and on the Team's Home. Shows only while this browser could
 * receive alerts and does not (never asked, or switched off here). On an iPhone in Safari (no push there) it says how to get them.
 */
export function PushOptIn({ userId, note, className }: { userId: string; note: string; className?: string }) {
  const [state, setState] = useState<State>('hidden');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!PUSH_PUBLIC_KEY || !window.isSecureContext) return;
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
      if (ios && !installed) setState('ios');
      return;
    }
    if (Notification.permission === 'default' || (Notification.permission === 'granted' && pushChosenOff(userId))) setState('ask');
  }, [userId]);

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

  if (state === 'hidden') return null;
  const ios = state === 'ios';
  return (
    <section aria-labelledby="push-h" className={cn('flex items-center gap-3 rounded-card border border-line bg-tint/60 py-2.5 pr-2.5 pl-4', className)}>
      <BellOff className="size-5 shrink-0 text-ink-2" aria-hidden />
      <div className="min-w-0 flex-1">
        <h2 id="push-h" className="text-sm font-semibold text-ink">
          {ios ? 'Get alerts on this iPhone' : 'Alerts are off on this device'}
        </h2>
        <p className="text-[13px] leading-snug text-pretty text-muted">{ios ? 'In Safari, tap Share, then Add to Home Screen. Open INDFURN from there and turn alerts on.' : note}</p>
        {error ? (
          <p role="alert" className="mt-1 text-[13px] text-danger">
            {error}
          </p>
        ) : null}
      </div>
      {ios ? null : (
        <Button size="sm" className="hit-44 h-10" onClick={() => void turnOn()} disabled={busy}>
          {busy ? 'Turning on…' : 'Turn on'}
        </Button>
      )}
    </section>
  );
}
