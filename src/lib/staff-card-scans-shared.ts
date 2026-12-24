/**
 * Client-safe types, UA/bot/geo helpers, and formatting utilities for staff ID card scan logs.
 */

export const CARD_SCAN_EVENTS = ['VIEW', 'CALL', 'WHATSAPP', 'VCARD', 'EMERGENCY_CALL', 'FLIP'] as const;
export type CardScanEvent = (typeof CARD_SCAN_EVENTS)[number];

export const CARD_BUTTON_CLICK_EVENTS: readonly CardScanEvent[] = ['CALL', 'WHATSAPP', 'VCARD', 'EMERGENCY_CALL'];

export type CardScanRow = {
  id: number;
  profile_id: string;
  employee_code: string;
  full_name: string;
  organisation: string | null;
  card_status: 'ACTIVE' | 'INACTIVE';
  event_type: CardScanEvent;
  city: string | null;
  region: string | null;
  country: string | null;
  device_label: string | null;
  scanner_name: string | null;
  scanner_code: string | null;
  created_at: string;
};

export type CardScanSummary = {
  total_30d: number;
  unique_30d: number;
  revoked_7d: number;
  latest_revoked_at: string | null;
  latest_revoked_code: string | null;
  latest_revoked_name: string | null;
  latest_revoked_city: string | null;
  latest_revoked_device: string | null;
};

type HeaderLike = { get(name: string): string | null; has?(name: string): boolean };

const BOT_UA_RE =
  /(WhatsApp|facebookexternalhit|Facebot|TelegramBot|Slackbot|Slack-ImgProxy|Discordbot|Twitterbot|LinkedInBot|Googlebot|Bingbot|Applebot|Pinterestbot|SkypeUriPreview|Embedly|vkShare|HeadlessChrome|Lighthouse|vercel-screenshot|curl\/|wget\/|python-requests|bot\b|crawler|spider)/i;

/** Skips link-preview bots, crawlers, HEAD requests, and router/browser prefetches so only real human scans are logged. */
export function isBotOrPrefetchRequest(headers: HeaderLike, method = 'GET'): boolean {
  if (method.toUpperCase() === 'HEAD') return true;
  const purpose = (headers.get('purpose') ?? '').toLowerCase();
  const secPurpose = (headers.get('sec-purpose') ?? '').toLowerCase();
  const xPurpose = (headers.get('x-purpose') ?? '').toLowerCase();
  if (purpose === 'prefetch' || purpose === 'preview') return true;
  if (secPurpose.includes('prefetch') || secPurpose.includes('preview')) return true;
  if (xPurpose === 'preview' || xPurpose === 'prefetch') return true;
  if (headers.has?.('next-router-prefetch') || headers.get('next-router-prefetch') !== null) return true;
  if (headers.get('x-middleware-prefetch') === '1') return true;
  const ua = headers.get('user-agent') ?? '';
  if (!ua.trim()) return true;
  return BOT_UA_RE.test(ua);
}

/** Compact human-readable device + browser summary ("iPhone · Safari", "Android · Chrome"). Never stores verbose raw UAs. */
export function compactScanDeviceLabel(ua: string | null | undefined): string {
  const s = ua ?? '';
  const device = /iPhone/i.test(s)
    ? 'iPhone'
    : /iPad/i.test(s)
      ? 'iPad'
      : /Android/i.test(s)
        ? 'Android'
        : /Windows/i.test(s)
          ? 'Windows'
          : /Macintosh|Mac OS X/i.test(s)
            ? 'Mac'
            : /Linux/i.test(s)
              ? 'Linux'
              : 'Unknown device';
  const browser = /Edg(A|iOS)?\//i.test(s)
    ? 'Edge'
    : /SamsungBrowser\//i.test(s)
      ? 'Samsung Internet'
      : /(OPR|OPT|Opera)\//i.test(s)
        ? 'Opera'
        : /(Firefox|FxiOS)\//i.test(s)
          ? 'Firefox'
          : /(Chrome|CriOS)\//i.test(s)
            ? 'Chrome'
            : /Safari\//i.test(s)
              ? 'Safari'
              : '';
  return browser ? `${device} · ${browser}` : device;
}

/** Safely decodes a URL-encoded Vercel geo header (e.g. "New%20Delhi" -> "New Delhi"). */
export function decodeGeoHeader(value: string | null | undefined, maxLen = 80): string | null {
  const raw = (value ?? '').trim();
  if (!raw || raw.toLowerCase() === 'unknown') return null;
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }
  const clean = decoded.trim().slice(0, maxLen);
  return clean && clean.toLowerCase() !== 'unknown' ? clean : null;
}

export const CARD_SCAN_EVENT_LABEL: Record<CardScanEvent, string> = {
  VIEW: 'Scanned',
  CALL: 'Called',
  WHATSAPP: 'WhatsApp',
  VCARD: 'Saved contact',
  EMERGENCY_CALL: 'Emergency call',
  FLIP: 'Flipped card',
};

/** Formats location + device concisely: "Manjeri, KL · iPhone · Safari". */
export function formatScanLocationDevice(scan: Pick<CardScanRow, 'city' | 'region' | 'country' | 'device_label'>): string {
  const loc = [scan.city, scan.region].filter(Boolean).join(', ') || scan.country || 'Unknown location';
  const dev = scan.device_label || 'Unknown device';
  return `${loc} · ${dev}`;
}

/** Formats an ISO timestamp in IST as "18 Dec, 5:42 PM". Normalises non-breaking spaces so SSR and browser match byte-for-byte. */
export function formatScanTimeIst(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })
    .format(d)
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/\b(am|pm)\b/i, (m) => m.toUpperCase());
}

/** Relative time wording ("just now", "14 mins ago", "2 hrs ago", "3 days ago"). */
export function formatRelativeScanTime(iso: string, nowMs = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return 'recently';
  const diffSec = Math.max(0, Math.floor((nowMs - then) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return mins === 1 ? '1 min ago' : `${mins} mins ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return hrs === 1 ? '1 hr ago' : `${hrs} hrs ago`;
  const days = Math.floor(hrs / 24);
  return days === 1 ? 'yesterday' : `${days} days ago`;
}
