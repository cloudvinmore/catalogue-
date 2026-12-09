import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

/*
 * Photos for dealers. A dealer session has NO Storage access (030), so the server signs with the service role.
 *
 * RULE: pass only paths that came back from `dealer_products` / `dealer_variants` for THIS request, read with the dealer's
 * own session. Those views are the access check (firm, brand, visibility). Never a path from a client, a URL or any other
 * table. `src/lib/dealer/catalogue.ts` is the only caller.
 *
 * Signed for 1 h and reused for 45 min: short, because a link already handed out keeps working after access ends.
 */
const SIGN_S = 60 * 60;
const REUSE_MS = 45 * 60_000;
const MAX_ENTRIES = 5000;
const cached = new Map<string, { url: string; until: number }>(); // oldest first

export async function signDealerImages(paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const path of new Set(paths.filter(Boolean))) {
    const hit = cached.get(path);
    if (hit && hit.until > now) out[path] = hit.url;
    else missing.push(path);
  }
  if (missing.length === 0) return out;

  const { data, error } = await createAdminClient().storage.from('product-images').createSignedUrls(missing, SIGN_S);
  if (error) console.error('[dealer] sign photos', error.message);
  for (const item of data ?? []) {
    if (!item.path || !item.signedUrl) continue;
    const url = viaLocalProxy(item.signedUrl);
    out[item.path] = url;
    cached.delete(item.path);
    cached.set(item.path, { url, until: now + REUSE_MS });
  }
  for (const key of cached.keys()) {
    if (cached.size <= MAX_ENTRIES) break;
    cached.delete(key);
  }
  return out;
}
