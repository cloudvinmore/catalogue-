// Pure signed cookie codec for the showroom slideshow filter (no next/headers or server-only,
// so unit tests in scripts/check-slideshow-filters.ts exercise the exact HMAC, TTL and user binding).
import { sign, verifies } from '@/lib/cookie-sign';
import { slideshowFilterSchema } from '@/lib/kiosk-filter-schema';
import {
  SLIDESHOW_COOKIE_MAX_AGE_S,
  type SlideshowFilter,
} from '@/lib/kiosk-shared';

const PREFIX = 'ss';

export function encodeSlideshowFilterCookie(
  uid: string,
  filter: SlideshowFilter,
  nowMs = Date.now(),
): string {
  const parsed = slideshowFilterSchema.safeParse(filter);
  const safe: SlideshowFilter = parsed.success
    ? parsed.data
    : { brand: 'ALL', categories: [], colour: null, availability: [], recentlyAdded: false, tags: [] };
  // Never store an empty mrp wrapper.
  const payload: Record<string, unknown> = {
    brand: safe.brand,
    categories: safe.categories,
    colour: safe.colour,
    availability: safe.availability,
    recentlyAdded: safe.recentlyAdded,
    tags: safe.tags,
  };
  if (safe.mrp && (safe.mrp.min != null || safe.mrp.max != null)) {
    payload.mrp = {
      ...(safe.mrp.min != null ? { min: safe.mrp.min } : {}),
      ...(safe.mrp.max != null ? { max: safe.mrp.max } : {}),
    };
  }
  const exp = Math.floor(nowMs / 1000) + SLIDESHOW_COOKIE_MAX_AGE_S;
  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const body = `${PREFIX}:${uid}:${exp}:${encoded}`;
  return `${body}.${sign(body)}`;
}

export function decodeSlideshowFilterCookie(
  raw: string | undefined | null,
  uid: string,
  nowMs = Date.now(),
): SlideshowFilter | null {
  if (!raw || !uid) return null;
  const dot = raw.lastIndexOf('.');
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);
  if (!mac || !verifies(body, mac)) return null;

  const parts = body.split(':');
  if (parts.length !== 4 || parts[0] !== PREFIX) return null;
  const [, cookieUid, expRaw, encoded] = parts;
  if (cookieUid !== uid) return null;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp <= Math.floor(nowMs / 1000)) return null;

  try {
    const json = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as unknown;
    const parsed = slideshowFilterSchema.safeParse(json);
    if (!parsed.success) return null;
    const out: SlideshowFilter = {
      brand: parsed.data.brand,
      categories: parsed.data.categories,
      colour: parsed.data.colour,
      availability: parsed.data.availability,
      recentlyAdded: parsed.data.recentlyAdded,
      tags: parsed.data.tags,
    };
    if (parsed.data.mrp && (parsed.data.mrp.min != null || parsed.data.mrp.max != null)) {
      out.mrp = {
        ...(parsed.data.mrp.min != null ? { min: parsed.data.mrp.min } : {}),
        ...(parsed.data.mrp.max != null ? { max: parsed.data.mrp.max } : {}),
      };
    }
    return out;
  } catch {
    return null;
  }
}
