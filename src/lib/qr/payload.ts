import { APP_URL } from '@/lib/env';

export const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,49}$/;

/** URL printed in product/box stickers. Resolves only inside the signed-in app. */
export function productQrUrl(sku: string): string {
  return `${APP_URL}/p/${encodeURIComponent(sku.toUpperCase())}`;
}

/** Accepts "https://<any-host>/p/<SKU>" or a raw "<SKU>". Returns the SKU or null. */
export function parseProductQr(text: string): string | null {
  let value = text.trim();
  try {
    const url = new URL(value);
    const parts = url.pathname.split('/').filter(Boolean);
    const i = parts.indexOf('p');
    if (i === -1 || !parts[i + 1]) return null;
    value = decodeURIComponent(parts[i + 1]);
  } catch {
    // raw SKU
  }
  value = value.toUpperCase();
  return SKU_RE.test(value) ? value : null;
}
