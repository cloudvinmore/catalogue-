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

export const PICKUP_TOKEN_RE = /^[0-9a-f]{48}$/;

/** URL in the return-pickup QR on a dealer's complaint card. No prices, no customer data: a token only. */
export function pickupQrUrl(token: string): string {
  return `${getQrBaseUrl()}/pickup/${token}`;
}

/**
 * Reads a return-pickup QR: "http(s)://<our host>/pickup/<48 hex>" (or the bare token). Anything else is null.
 * Reading it never confirms anything: the signed-in collector still presses Confirm.
 */
export function parsePickupQr(text: string, hosts: readonly string[] = []): string | null {
  const value = text.trim();
  if (!value || value.length > 500) return null;
  if (PICKUP_TOKEN_RE.test(value.toLowerCase()) && !/^[a-z][a-z0-9+.-]*:/i.test(value)) return value.toLowerCase();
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
  if (parts.length !== 2 || parts[0] !== 'pickup') return null;
  const token = parts[1].toLowerCase();
  return PICKUP_TOKEN_RE.test(token) ? token : null;
}

/** Default wording of the event on a tent card. */
export const DEFAULT_EXPO_EVENT = 'the INDFURN expo';

/** The exact text a visitor's WhatsApp opens with. `parseExpoWhatsappQr` reads the SKU back out of the `(<SKU>)` part. */
export function expoWhatsappMessage(name: string, sku: string, event: string): string {
  return `Hello INDFURN, I'm interested in ${name.trim()} (${sku.toUpperCase()}), seen at ${event.trim() || DEFAULT_EXPO_EVENT}.`;
}

const EXPO_MESSAGE_RE = /^Hello INDFURN, I'm interested in [\s\S]* \(([A-Za-z0-9][A-Za-z0-9._-]{1,49})\), seen at [\s\S]+\.$/;

/**
 * STAFF scanner only. Reads a visitor tent-card QR: strictly `https://wa.me/<digits>?text=<message>` where the message is the one
 * `expoWhatsappMessage` writes, and returns its uppercase SKU. Any other link (a different host, extra parameters, other text) is null.
 * Never used by the dealer scanner or any public page.
 */
export function parseExpoWhatsappQr(text: string): string | null {
  const value = text.trim();
  if (!value || value.length > 800) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.host !== 'wa.me' || url.username || url.password || url.hash) return null;
  if (!/^\/[0-9]{10,15}$/.test(url.pathname)) return null;
  const keys = [...url.searchParams.keys()];
  if (keys.length !== 1 || keys[0] !== 'text') return null;
  const message = url.searchParams.get('text') ?? '';
  const sku = EXPO_MESSAGE_RE.exec(message)?.[1]?.toUpperCase();
  return sku && SKU_RE.test(sku) ? sku : null;
}
