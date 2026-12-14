'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { PUSH_SAVED_KEY } from '@/lib/notifications/shared';
import { cn } from '@/lib/utils';

const PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';
const DISMISSED = 'indfurn_push_dismissed';

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

const call = (method: 'POST' | 'DELETE', body: unknown) => fetch('/api/push/subscribe', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** Subscribes this browser (permission already granted) and saves it for the signed-in person. Returns an error to show. */
async function subscribe(): Promise<string | null> {
  const registration = await navigator.serviceWorker.ready;
  const key = keyBytes(PUBLIC_KEY);
  let subscription = await registration.pushManager.getSubscription();
  // Made under an older key pair: it could never be sent to again.
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await call('DELETE', { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const res = await call('POST', subscription.toJSON());
  if (res.ok) return null;
  if (res.status === 409) await subscription.unsubscribe(); // a shared showroom tablet: nothing is left behind on it
  return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Could not turn alerts on. Try again.';
}

type State = 'hidden' | 'ask' | 'ios';

/**
 * The one-tap "Turn on instant alerts" card. Shows only when this browser can ask and has not been asked; once allowed it
 * stays out of the way and quietly re-saves the subscription for whoever is signed in. On an iPhone in Safari (no push there)
 * it says how to get it instead. "Not now" is remembered on this device.
 */
export function PushOptIn({ userId, note, className }: { userId: string; note: string; className?: string }) {
  const [state, setState] = useState<State>('hidden');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!PUBLIC_KEY || !window.isSecureContext) return;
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
    if (Notification.permission !== 'granted') return;
    try {
      if (sessionStorage.getItem(PUSH_SAVED_KEY) === userId) return;
      sessionStorage.setItem(PUSH_SAVED_KEY, userId);
    } catch {
      /* storage blocked: saving twice does no harm */
    }
    void subscribe().catch(() => {});
  }, [userId]);

  async function turnOn() {
    setBusy(true);
    setError(null);
    try {
      // First, straight from the tap: browsers only ask in answer to one.
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') return setState('hidden');
      const problem = await subscribe();
      if (problem) return setError(problem);
      setState('hidden');
    } catch {
      setError('Could not turn alerts on. Check the connection and try again.');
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
          {ios ? 'Get instant alerts on this iPhone' : 'Turn on instant alerts'}
        </h2>
        <p className="mt-0.5 text-[13px] text-pretty text-muted">
          {ios ? 'In Safari tap Share, then Add to Home Screen. Open INDFURN from there and turn alerts on.' : note}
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
            {busy ? 'Turning on…' : 'Turn on alerts'}
          </Button>
        )}
        <Button variant="ghost" onClick={dismiss} disabled={busy}>
          Not now
        </Button>
      </div>
    </section>
  );
}
