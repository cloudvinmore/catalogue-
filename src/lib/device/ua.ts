// Short device wording for the owner's screens. Pure and client-safe.
import { parseDeviceInfo, sanitizeDeviceHint } from '@/lib/device-info';

/**
 * Clean human-readable device summary ("Android Phone · Chrome", "iPhone (iOS) · Installed app").
 * Prefers a sanitized client-captured hint (which distinguishes iPadOS desktop-mode UAs, PWA standalone mode, and models),
 * otherwise parses the raw User-Agent header. Display only: proves nothing about identity.
 */
export function summarizeUserAgent(ua: string | null | undefined, clientHint?: string | null): string {
  const hinted = sanitizeDeviceHint(clientHint);
  if (hinted) return hinted;
  return parseDeviceInfo(ua).storedSummary;
}

const IST = 'Asia/Kolkata';
const dayKey = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: IST }).format(d);

/** "today", "yesterday" or "3 Dec" (India time). */
export function shortDay(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const key = dayKey(d);
  if (key === dayKey(now)) return 'today';
  if (key === dayKey(new Date(now.getTime() - 86_400_000))) return 'yesterday';
  return new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: IST }).format(d);
}

/** "Android Phone · Chrome · registered 3 Dec · last used today". */
export function deviceSummary(d: { ua_summary: string | null; bound_at: string; last_seen_at: string | null }, now: Date = new Date()): string {
  const info = parseDeviceInfo(d.ua_summary);
  const headline = info.model ? `${info.label} · ${info.model}` : info.label;
  return [headline, `registered ${shortDay(d.bound_at, now)}`, d.last_seen_at ? `last used ${shortDay(d.last_seen_at, now)}` : null]
    .filter(Boolean)
    .join(' · ');
}

/** Whether an instant falls on today's date in India. */
export const isTodayInIndia = (iso: string, now: Date = new Date()) => dayKey(new Date(iso)) === dayKey(now);
