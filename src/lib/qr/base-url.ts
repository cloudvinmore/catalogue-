import { APP_URL } from '@/lib/env';

const DEFAULT_LOCAL = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;
const TUNNEL_HOST = /\.(trycloudflare\.com|ngrok(-free)?\.app|ngrok\.io|loca\.lt)$/i;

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

export type CardOriginStatus = {
  origin: string;
  isProductionSafe: boolean;
  reason: string | null;
};

/**
 * Strict origin check for permanent 5-to-6-year PVC staff ID card exports.
 * Refuses http://, localhost, LAN IPs, and temporary tunnel hosts unless explicitly overridden as a non-print draft.
 */
export function getPermanentCardOrigin(opts?: { originOverride?: string }): CardOriginStatus {
  const raw = (opts?.originOverride ?? getQrBaseUrl()).trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return { origin: raw, isProductionSafe: false, reason: 'NEXT_PUBLIC_APP_URL is not a valid URL.' };
  }
  const host = parsed.hostname.toLowerCase();
  const isLocalHost = host === 'localhost' || host === '127.0.0.1' || host === '0.0.0.0' || host.endsWith('.local');
  const isPrivateIp = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
  const isTunnel = TUNNEL_HOST.test(host);
  const isVercelPreview = host.endsWith('.vercel.app');
  if (parsed.protocol !== 'https:') {
    return { origin: parsed.origin, isProductionSafe: false, reason: `Uses ${parsed.protocol} instead of https://.` };
  }
  if (isLocalHost || isPrivateIp) {
    return { origin: parsed.origin, isProductionSafe: false, reason: `Points to local address ${host}.` };
  }
  if (isTunnel) {
    return { origin: parsed.origin, isProductionSafe: false, reason: `Points to temporary tunnel ${host}.` };
  }
  if (isVercelPreview) {
    return { origin: parsed.origin, isProductionSafe: false, reason: `Points to preview domain ${host}, not the permanent domain.` };
  }
  return { origin: parsed.origin, isProductionSafe: true, reason: null };
}

/** What a person reads when the address is wrong: the reason itself is for developers (`getPermanentCardOrigin`). */
export const UNSAFE_CARD_ADDRESS = 'Do not print cards yet. The web address needs fixing. Contact support.';

/** Strict permanent card QR URL (`HTTPS://<HOST>/I/<48-HEX>`). Throws if token is missing or origin is unsafe without draft opt-in. */
export function buildPermanentCardQrUrl(token: string | null | undefined, opts?: { allowUnsafeOrigin?: boolean; originOverride?: string }): string {
  const clean = (token ?? '').trim().toLowerCase();
  if (!/^[0-9a-f]{48}$/.test(clean)) {
    throw new Error('This person has no card yet. Contact support.');
  }
  const status = getPermanentCardOrigin({ originOverride: opts?.originOverride });
  if (!status.isProductionSafe && !opts?.allowUnsafeOrigin) {
    console.error('[card-print] unsafe address:', status.reason);
    throw new Error(UNSAFE_CARD_ADDRESS);
  }
  return `${status.origin.toUpperCase()}/I/${clean.toUpperCase()}`;
}
