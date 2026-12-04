import { APP_URL } from '@/lib/env';
import { getQrBaseUrl } from '@/lib/qr/base-url';

export const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,49}$/;

/** URL printed in product/box stickers. Resolves only inside the signed-in app. */
export function productQrUrl(sku: string): string {
  return `${getQrBaseUrl()}/p/${encodeURIComponent(sku.toUpperCase())}`;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).host.toLowerCase();
  } catch {
    return null;
  }
}

/**
 * Reads an INDFURN product sticker. Accepts ONLY:
 *   - "http(s)://<our host>/p/<SKU>", where our host is the sticker host (NEXT_PUBLIC_APP_URL) or one passed in
 *     `hosts` (the browser's own host: LAN IP, tunnel), and the path is exactly /p/<SKU>
 *   - a bare SKU (no spaces, with a digit or a hyphen, as every catalogue code has)
 * Anything else (another website, upi://, mailto:, tel:, WIFI:, free text) returns null, so callers can say
 * "Not an INDFURN QR code" instead of opening or searching for it.
 */
export function parseProductQr(text: string, hosts: readonly string[] = []): string | null {
  let value = text.trim();
  if (!value || value.length > 500) return null;
  if (/^[a-z][a-z0-9+.-]*:/i.test(value)) {
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const ours = new Set([hostOf(APP_URL), ...hosts.map((h) => h.toLowerCase())].filter(Boolean));
    if (!ours.has(url.host.toLowerCase())) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts.length !== 2 || parts[0] !== 'p') return null;
    try {
      value = decodeURIComponent(parts[1]);
    } catch {
      return null;
    }
  } else if (!/[0-9-]/.test(value)) {
    return null; // a bare word ("PAY", "HELLO") is not a product code
  }
  value = value.toUpperCase();
  return SKU_RE.test(value) ? value : null;
}
