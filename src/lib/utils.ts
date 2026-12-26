import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

const NAME_TITLES = new Set(['mr', 'mrs', 'ms', 'miss', 'dr', 'er', 'ar', 'sri', 'smt']);

/** "Thouheed Sha" -> "TS", "Rajesh K Menon" -> "RM", "Anu" -> "AN". Always two letters: first and last name, or a single name's first two; titles like "Dr." are skipped. */
export function initialsOf(name: string | null | undefined): string {
  const words = (name ?? '')
    .split(/\s+/)
    .map((w) => w.replace(/^[^\p{L}]+/u, ''))
    .filter((w) => w && !NAME_TITLES.has(w.replace(/\./g, '').toLowerCase()));
  if (!words.length) return '?';
  const letter = (w: string) => (Array.from(w)[0] ?? '').toUpperCase();
  return words.length === 1 ? Array.from(words[0]).slice(0, 2).join('').toUpperCase() : `${letter(words[0])}${letter(words[words.length - 1])}`;
}

/**
 * Only allow safe internal relative redirects ("/p/SKU", never "//evil.com", "https://...", "/owner/*", "/login", "/api/*").
 */
export function safeNextPath(next: unknown, fallback = '/'): string {
  if (typeof next !== 'string') return fallback;
  const trimmed = next.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) return fallback;
  if (/[\u0000-\u001f\u007f\\]/.test(trimmed)) return fallback;
  try {
    const url = new URL(trimmed, 'http://localhost');
    if (url.origin !== 'http://localhost') return fallback;
    const path = url.pathname.toLowerCase();
    if (path === '/owner' || path.startsWith('/owner/')) return fallback;
    if (path === '/login' || path.startsWith('/login/')) return fallback;
    if (path === '/ops/login' || path.startsWith('/ops/login/')) return fallback;
    if (path === '/api' || path.startsWith('/api/')) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

export type ActionResult<T = undefined> = ({ ok: true } & (T extends undefined ? object : { data: T })) | { ok: false; error: string };

/**
 * Staff ID fields: uppercase what was typed or pasted in place (caret kept), so `in1027` reads as `IN1027` while
 * typing. Returns the new value; for React Hook Form, call it before the registered onChange.
 */
export function upperCaseInput(e: { target: HTMLInputElement }): string {
  const el = e.target;
  const upper = el.value.toUpperCase();
  if (upper !== el.value) {
    const { selectionStart, selectionEnd } = el;
    el.value = upper;
    if (selectionStart !== null && selectionEnd !== null) el.setSelectionRange(selectionStart, selectionEnd);
  }
  return upper;
}
