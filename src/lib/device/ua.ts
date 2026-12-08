// Short device wording for the owner's screens. Pure and client-safe.

/** "iPhone · Safari" from a user-agent string. Display only: a user-agent proves nothing. */
export function summarizeUserAgent(ua: string | null | undefined): string {
  const s = ua ?? '';
  const device = /iPhone/.test(s)
    ? 'iPhone'
    : /iPad/.test(s)
      ? 'iPad'
      : /Android/.test(s)
        ? /Mobile/.test(s) ? 'Android phone' : 'Android tablet'
        : /Windows/.test(s)
          ? 'Windows PC'
          : /Macintosh/.test(s)
            ? 'Mac or iPad' // iPadOS asks for desktop sites with a Mac user-agent
            : /Linux/.test(s)
              ? 'Linux PC'
              : 'Unknown device';
  const browser = /Edg(A|iOS)?\//.test(s)
    ? 'Edge'
    : /SamsungBrowser\//.test(s)
      ? 'Samsung Internet'
      : /(Firefox|FxiOS)\//.test(s)
        ? 'Firefox'
        : /(Chrome|CriOS)\//.test(s)
          ? 'Chrome'
          : /Safari\//.test(s)
            ? 'Safari'
            : '';
  return browser ? `${device} · ${browser}` : device;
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

/** "iPhone · Safari · bound 3 Dec · seen today". */
export function deviceSummary(d: { ua_summary: string | null; bound_at: string; last_seen_at: string | null }, now: Date = new Date()): string {
  return [d.ua_summary ?? 'Unknown device', `bound ${shortDay(d.bound_at, now)}`, d.last_seen_at ? `seen ${shortDay(d.last_seen_at, now)}` : null]
    .filter(Boolean)
    .join(' · ');
}

/** Whether an instant falls on today's date in India. */
export const isTodayInIndia = (iso: string, now: Date = new Date()) => dayKey(new Date(iso)) === dayKey(now);
