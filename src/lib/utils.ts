import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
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
    if (path === '/api' || path.startsWith('/api/')) return fallback;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return fallback;
  }
}

export type ActionResult<T = undefined> = ({ ok: true } & (T extends undefined ? object : { data: T })) | { ok: false; error: string };
