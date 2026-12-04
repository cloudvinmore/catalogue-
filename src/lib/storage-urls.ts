import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { viaLocalProxy } from '@/lib/supabase/local-proxy';

/*
 * Signed URLs for MEDIA every internal role may read (storage RLS: app.is_internal()), cached in this server's memory so a
 * warm page makes no Storage call. The type below is the allow-list: claim photos and videos, visiting cards and any other
 * private document are signed per request with signPrivatePaths and can never be passed here.
 * Callers pass only paths they read through the viewer's own session (RLS decided who sees the path).
 *
 *   product-images, hero-videos: signed 6 h, reused 5 h. A photo keeps one URL, so phones serve it from their HTTP cache, and
 *                                an open catalogue or looping video does not run into an expired link.
 *   staff-avatars:               signed 15 min, reused 10 min.
 */
const POLICY = {
  'product-images': { signS: 6 * 60 * 60, reuseMs: 5 * 60 * 60_000 },
  'hero-videos': { signS: 6 * 60 * 60, reuseMs: 5 * 60 * 60_000 },
  'staff-avatars': { signS: 15 * 60, reuseMs: 10 * 60_000 },
} as const;

export type MediaBucket = keyof typeof POLICY;

const MAX_ENTRIES = 5000; // the catalogue alone is several hundred photos
const cached = new Map<string, { url: string; until: number }>(); // key: <bucket>:<path>, oldest first

/** Path → signed URL. At most one createSignedUrls call per bucket, none when everything is warm. */
export async function signMediaPaths(bucket: MediaBucket, paths: string[]): Promise<Record<string, string>> {
  const now = Date.now();
  const out: Record<string, string> = {};
  const missing: string[] = [];
  for (const path of new Set(paths.filter(Boolean))) {
    const hit = cached.get(`${bucket}:${path}`);
    if (hit && hit.until > now) out[path] = hit.url;
    else missing.push(path);
  }
  if (missing.length === 0) return out;

  const { signS, reuseMs } = POLICY[bucket];
  const supabase = await createClient();
  const { data } = await supabase.storage.from(bucket).createSignedUrls(missing, signS);
  for (const item of data ?? []) {
    if (!item.path || !item.signedUrl) continue;
    const url = viaLocalProxy(item.signedUrl);
    out[item.path] = url;
    const key = `${bucket}:${item.path}`;
    cached.delete(key);
    cached.set(key, { url, until: now + reuseMs });
  }
  for (const key of cached.keys()) {
    if (cached.size <= MAX_ENTRIES) break;
    cached.delete(key);
  }
  return out;
}

/** Deletes media objects and forgets their links (on this server instance; others drop theirs when the TTL ends). */
export async function removeMedia(supabase: Awaited<ReturnType<typeof createClient>>, bucket: MediaBucket, paths: string[]) {
  for (const path of paths) cached.delete(`${bucket}:${path}`);
  return supabase.storage.from(bucket).remove(paths);
}
