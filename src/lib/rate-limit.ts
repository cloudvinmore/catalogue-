import 'server-only';

/**
 * Small in-memory sliding-window limiter. Per server instance only (fine for a single
 * VPS container; on Vercel it limits per warm instance). Swap for Upstash/Redis if needed.
 */
const buckets = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= limit) {
    buckets.set(key, hits);
    return { ok: false, retryAfterSec: Math.ceil((windowMs - (now - hits[0])) / 1000) };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.some((t) => now - t < windowMs)) buckets.delete(k);
  }
  return { ok: true, retryAfterSec: 0 };
}

/**
 * Check without counting: is `key` already at `limit` hits in the window? Pair with `recordHit` to count only some
 * outcomes (for example failures only), so successful use can never exhaust a shared limit.
 */
export function rateLimitPeek(key: string, limit: number, windowMs: number): { ok: boolean; retryAfterSec: number } {
  const now = Date.now();
  const hits = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  buckets.set(key, hits);
  return hits.length >= limit ? { ok: false, retryAfterSec: Math.ceil((windowMs - (now - hits[0])) / 1000) } : { ok: true, retryAfterSec: 0 };
}

/** Count one hit against `key` (see `rateLimitPeek`). */
export function recordHit(key: string): void {
  const hits = buckets.get(key) ?? [];
  hits.push(Date.now());
  buckets.set(key, hits);
}

/** Forget a key's hits (a correct PIN ends the run of wrong ones). */
export function resetRateLimit(key: string): void {
  buckets.delete(key);
}

/**
 * The caller's address, taking only what a proxy we run can vouch for. A client can send any X-Forwarded-For it likes, and a
 * trusted proxy APPENDS the address it saw, so the entry TRUSTED_PROXY_HOPS from the right is the real one (default 1: one
 * proxy such as Caddy). x-vercel-forwarded-for is believed only when actually running on Vercel.
 */
export function clientIp(headers: Headers): string {
  const vercel = process.env.VERCEL ? headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() : '';
  if (vercel) return vercel;
  const configured = Number.parseInt(process.env.TRUSTED_PROXY_HOPS ?? '1', 10);
  const hops = Number.isInteger(configured) && configured >= 0 ? configured : 1;
  const chain = (headers.get('x-forwarded-for') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  return (hops > 0 ? chain[chain.length - hops] : '') || headers.get('x-real-ip') || 'unknown';
}
