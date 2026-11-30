'use client';

import { browserSupportsWebAuthn, platformAuthenticatorIsAvailable, startAuthentication, startRegistration, WebAuthnError } from '@simplewebauthn/browser';
import type { Portal } from '@/lib/auth/portal';

type RegOptions = Parameters<typeof startRegistration>[0]['optionsJSON'];
type AuthOptions = Parameters<typeof startAuthentication>[0]['optionsJSON'];

/** True when this browser/device can do Face ID / fingerprint here (needs https or localhost, plus a platform authenticator). */
export async function biometricsAvailable(): Promise<boolean> {
  if (typeof window === 'undefined' || !window.isSecureContext || !browserSupportsWebAuthn()) return false;
  try {
    return await platformAuthenticatorIsAvailable();
  } catch {
    return false;
  }
}

/** Why Face ID / fingerprint cannot be used on this page, in plain words (or null when it can). */
export function biometricsBlockedReason(): string | null {
  if (typeof window === 'undefined') return null;
  if (!window.isSecureContext) return 'Face ID and fingerprint need a secure page (https, or http://localhost).';
  if (!browserSupportsWebAuthn()) return 'This browser does not support Face ID or fingerprint sign-in.';
  return null;
}

const registeredKey = (userId: string) => `indfurn.passkey.registered.${userId}`;
export const dismissedKey = (userId: string) => `indfurn.passkey.dismissed.${userId}`;
export const markRegisteredHere = (userId: string) => window.localStorage.setItem(registeredKey(userId), '1');
export const isRegisteredHere = (userId: string) => window.localStorage.getItem(registeredKey(userId)) === '1';

export function deviceLabel(): string {
  const ua = navigator.userAgent;
  const device = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android phone' : /Windows/.test(ua) ? 'Windows PC' : /Macintosh/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux PC' : 'This device';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : '';
  return browser ? `${device}, ${browser}` : device;
}

async function post<T>(url: string, body: unknown): Promise<{ ok: boolean; status: number; data: T & { error?: string } }> {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, data: (await res.json().catch(() => ({}))) as T & { error?: string } };
}

function friendly(e: unknown): string {
  if (e instanceof WebAuthnError && e.code === 'ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED') return 'This device is already registered.';
  if (e instanceof Error && (e.name === 'NotAllowedError' || (e instanceof WebAuthnError && e.code === 'ERROR_CEREMONY_ABORTED'))) return 'Cancelled. Tap the button to try again.';
  return 'Face ID / fingerprint did not work on this device.';
}

/** Signed-in user binds this device's biometrics. */
export async function enableBiometrics(userId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  const start = await post<{ options: RegOptions; challengeId: string }>('/api/webauthn/register/options', {});
  if (!start.ok) return { ok: false, error: start.data.error ?? 'Could not start. Try again.' };
  let response;
  try {
    response = await startRegistration({ optionsJSON: start.data.options });
  } catch (e) {
    return { ok: false, error: friendly(e) };
  }
  const done = await post('/api/webauthn/register/verify', { challengeId: start.data.challengeId, response, deviceName: deviceLabel() });
  if (!done.ok) return { ok: false, error: done.data.error ?? 'Could not save this device.' };
  markRegisteredHere(userId);
  return { ok: true };
}

/** Pre-login: prove who you are with this device's biometrics. No employeeCode = the browser offers its own passkeys. */
export async function signInWithBiometrics(opts: { portal: Portal; employeeCode?: string; next?: string }): Promise<{ ok: true; redirect: string } | { ok: false; error: string; noPasskey?: boolean }> {
  const start = await post<{ options: AuthOptions; challengeId: string }>('/api/webauthn/login/options', { employee_code: opts.employeeCode, portal: opts.portal });
  if (!start.ok) {
    if (start.status === 404) return { ok: false, error: 'No Face ID / fingerprint is set up for this account.', noPasskey: true };
    return { ok: false, error: start.data.error ?? 'Could not start. Use your password instead.' };
  }
  let response;
  try {
    response = await startAuthentication({ optionsJSON: start.data.options });
  } catch (e) {
    return { ok: false, error: friendly(e) };
  }
  const done = await post<{ redirect: string }>('/api/webauthn/login/verify', { challengeId: start.data.challengeId, response, portal: opts.portal, next: opts.next });
  if (!done.ok) return { ok: false, error: done.data.error ?? 'Could not sign you in. Use your password instead.' };
  return { ok: true, redirect: done.data.redirect ?? '/' };
}
