import 'server-only';
import { cachedSignedUrls, forgetSignedUrls, type MediaBucket } from '@/lib/signed-url-cache';
import type { ImagePreset } from '@/lib/image-presets';
import { createClient } from '@/lib/supabase/server';

export type { MediaBucket };

/*
 * Signed URLs for internal and dealer screens that sign with the person's OWN session (Storage RLS applies to whoever signs).
 * The links are shared and stable for hours: see signed-url-cache.ts for the lifetimes and the rule that makes sharing safe.
 * Callers pass only paths they read through the viewer's own session (RLS decided who sees the path).
 */

/** Path → signed URL. At most one createSignedUrls call, none when every link is already cached. `preset`: a smaller copy (image-presets.ts, off by default). */
export async function signMediaPaths(bucket: MediaBucket, paths: string[], opts?: { preset?: ImagePreset }): Promise<Record<string, string>> {
  if (!paths.some(Boolean)) return {};
  // Created here, not inside the cached read: cookies() cannot be called there.
  const supabase = await createClient();
  return cachedSignedUrls(bucket, paths, supabase.storage.from(bucket), opts);
}

/** Deletes media objects and forgets their links. */
export async function removeMedia(supabase: Awaited<ReturnType<typeof createClient>>, bucket: MediaBucket, paths: string[]) {
  forgetSignedUrls(bucket, paths);
  return supabase.storage.from(bucket).remove(paths);
}
