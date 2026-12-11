import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

/*
 * Photos and banners for dealers. A dealer session has NO Storage access (030), so the server signs with the service role.
 *
 * RULE: pass only paths already checked against this firm for THIS request. Two sources, no others: paths that came back from
 * `dealer_products` / `dealer_variants`, read with the dealer's own session (`catalogue.ts`; those views are the access check),
 * and Home banner paths that `dealerHeroPick` allows for the firm's brands (`hero.ts`). Never a path from a client or a URL.
 *
 * Signed for 1 h and reused for 45 min: short, because a link already handed out keeps working after access ends.
 */
const SIGN_S = 60 * 60;
const REUSE_MS = 45 * 60_000;
const MAX_ENTRIES = 5000;
const cached = new Map<string, { url: string; until: number }>(); // oldest first

async function sign(bucket: string, paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const path of new Set(paths.filter(Boolean))) {
    const hit = cached.get(`${bucket}:${path}`);
    if (hit && hit.until > now) out[path] = hit.url;
    else missing.push(path);
  }
  if (missing.length === 0) return out;

  const { data, error } = await createAdminClient().storage.from(bucket).createSignedUrls(missing, SIGN_S);
  if (error) console.error('[dealer] sign files', error.message);
  for (const item of data ?? []) {
    if (!item.path || !item.signedUrl) continue;
    const url = viaLocalProxy(item.signedUrl);
    const key = `${bucket}:${item.path}`;
    out[item.path] = url;
    cached.delete(key);
    cached.set(key, { url, until: now + REUSE_MS });
  }
  for (const key of cached.keys()) {
    if (cached.size <= MAX_ENTRIES) break;
    cached.delete(key);
  }
  return out;
}

export const signDealerImages = (paths: string[]) => sign('product-images', paths);
export const signDealerVideos = sign;
