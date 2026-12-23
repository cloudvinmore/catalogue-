'use client';

import { PUSH_OFF_PREFIX } from '@/lib/notifications/shared';

/*
 * Browser side of Web Push (040), shared by the "Turn on instant alerts" card (`PushOptIn`, in the Bell) and the switch on /account. It talks only to
 * the existing `/api/push/subscribe` route (POST saves this browser for the signed-in person, DELETE removes it); no new endpoint.
 */
export const PUSH_PUBLIC_KEY = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? '';

function keyBytes(base64Url: string): Uint8Array<ArrayBuffer> {
  const base64 = (base64Url + '='.repeat((4 - (base64Url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

const sameKey = (a: ArrayBuffer | null, b: Uint8Array) => !!a && a.byteLength === b.length && new Uint8Array(a).every((v, i) => v === b[i]);

const call = (method: 'POST' | 'DELETE', body: unknown) => fetch('/api/push/subscribe', { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

/** The worker is registered by the root layout; waiting forever for one that never registers would hang a screen. */
export async function readyRegistration(timeoutMs = 4000): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  return Promise.race([navigator.serviceWorker.ready, new Promise<null>((resolve) => setTimeout(() => resolve(null), timeoutMs))]);
}

/** Subscribes this browser (permission already granted) and saves it for the signed-in person. Returns an error to show. */
export async function subscribeThisBrowser(): Promise<string | null> {
  const registration = await readyRegistration(8000);
  if (!registration) return 'Notifications need the app to finish loading. Reload the page and try again.';
  const key = keyBytes(PUSH_PUBLIC_KEY);
  let subscription = await registration.pushManager.getSubscription();
  // Made under an older key pair: it could never be sent to again.
  if (subscription && !sameKey(subscription.options.applicationServerKey, key)) {
    await call('DELETE', { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
    subscription = null;
  }
  subscription ??= await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const res = await call('POST', subscription.toJSON());
  if (res.ok) {
    rememberRefusal(false);
    return null;
  }
  if (res.status === 409) {
    rememberRefusal(true); // a shared showroom tablet: the quiet re-save stops asking
    await subscription.unsubscribe(); // and nothing is left behind on it
  }
  return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Unable to turn on notifications. Please try again.';
}

/*
 * The server refused this browser (409: a shared showroom tablet). It is the browser that is refused, not the person, so it
 * outlasts tabs and sign-ins. It ends when a tap on Enable succeeds, or after a week, in case the tablet stopped being shared.
 */
const REFUSED = 'indfurn_push_refused';
const REFUSED_MS = 7 * 24 * 60 * 60 * 1000;

export function pushRefused(): boolean {
  try {
    return Date.now() - Number(localStorage.getItem(REFUSED) ?? 0) < REFUSED_MS;
  } catch {
    return false;
  }
}

function rememberRefusal(refused: boolean): void {
  try {
    if (refused) localStorage.setItem(REFUSED, String(Date.now()));
    else localStorage.removeItem(REFUSED);
  } catch {
    /* storage blocked */
  }
}

/** Removes this browser's subscription for the signed-in person and from the browser. Returns an error to show. */
export async function unsubscribeThisBrowser(): Promise<string | null> {
  const registration = await readyRegistration();
  const subscription = registration ? await registration.pushManager.getSubscription() : null;
  if (!subscription) return null;
  const res = await call('DELETE', { endpoint: subscription.endpoint });
  if (!res.ok) return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Unable to turn off notifications. Please try again.';
  await subscription.unsubscribe();
  return null;
}

/** Whether this browser has a push subscription right now. */
export async function hasSubscription(): Promise<boolean> {
  const registration = await readyRegistration();
  return !!registration && !!(await registration.pushManager.getSubscription());
}

/*
 * "Off on this device" is the person's choice and is remembered per person on this browser, so the quiet re-save that runs while the
 * permission stays granted (`resaveSubscription`) never switches alerts back on behind their back.
 */
export function pushChosenOff(userId: string): boolean {
  try {
    return localStorage.getItem(PUSH_OFF_PREFIX + userId) === '1';
  } catch {
    return false;
  }
}

export function setPushChosenOff(userId: string, off: boolean): void {
  try {
    if (off) localStorage.setItem(PUSH_OFF_PREFIX + userId, '1');
    else localStorage.removeItem(PUSH_OFF_PREFIX + userId);
  } catch {
    /* storage blocked */
  }
}

export type PushEnvironment = 'ok' | 'ios-install' | 'unsupported' | 'unavailable';

/** Can this browser do push at all, and if not, why (so the card can say the right thing). */
export function pushEnvironment(): PushEnvironment {
  if (!PUSH_PUBLIC_KEY) return 'unavailable';
  const supported = window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  if (supported) return 'ok';
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
  return ios && !installed ? 'ios-install' : 'unsupported';
}
