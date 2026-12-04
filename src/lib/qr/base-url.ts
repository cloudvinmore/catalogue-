import { APP_URL } from '@/lib/env';

const DEFAULT_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1):3000$/;

/**
 * The address printed into every QR (staff ID cards and product stickers). NEXT_PUBLIC_APP_URL always wins when it is set to
 * a real address. Left at the localhost default, it is the address the person printing is on (a tunnel or LAN address),
 * because a phone cannot open localhost.
 */
export function getQrBaseUrl(): string {
  const set = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, '');
  if (set && (!DEFAULT_LOCAL.test(set) || typeof window === 'undefined')) return set;
  return typeof window === 'undefined' ? APP_URL : window.location.origin;
}
