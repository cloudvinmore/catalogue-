'use client';

import { COMPLAINT_BUCKET } from '@/lib/complaints/shared';
import { OFFLINE_ERROR } from '@/lib/net-action';
import { getBrowserClient } from '@/lib/supabase/client';
import { SIGNED_OUT_ERROR } from '@/lib/auth/messages';

export type UploadFolder = 'complaints' | 'inspections' | 'pickups';

/**
 * Uploads one file to complaint-media from the browser with the person's own session (the storage policy allows only
 * <folder>/<their id>/…). The server re-checks every path it is handed. Returns the path, or an error to show.
 */
export async function uploadComplaintFile(folder: UploadFolder, blob: Blob, ext: 'webp' | 'm4a' | 'webm', contentType: string): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const supabase = await getBrowserClient().catch((e: Error) => e);
  if (supabase instanceof Error) return { ok: false, error: supabase.message };
  const { data, error: who } = await supabase.auth.getUser();
  // supabase-js answers a dropped connection with no user: that is not a session that has ended.
  if (who?.name === 'AuthRetryableFetchError') return { ok: false, error: OFFLINE_ERROR };
  if (!data.user) return { ok: false, error: SIGNED_OUT_ERROR };
  const path = `${folder}/${data.user.id}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(COMPLAINT_BUCKET).upload(path, blob, { contentType, cacheControl: '31536000', upsert: false });
  if (error) return { ok: false, error: 'Unable to upload a file. Check your connection and try again.' };
  return { ok: true, path };
}

export async function removeComplaintFiles(paths: string[]) {
  if (paths.length) await (await getBrowserClient()).storage.from(COMPLAINT_BUCKET).remove(paths);
}

export type UploadItem = { folder: UploadFolder; blob: Blob; ext: 'webp' | 'm4a' | 'webm'; contentType: string };

/**
 * Uploads every item at once. `onProgress(done, total)` fires as each one finishes. When any fails, `uploaded` lists the
 * paths that did land so the caller can remove them, and `error` is the first failure. Paths come back in item order.
 */
export async function uploadComplaintFiles(items: UploadItem[], onProgress?: (done: number, total: number) => void): Promise<{ ok: true; paths: string[] } | { ok: false; error: string; uploaded: string[] }> {
  let done = 0;
  const settled = await Promise.allSettled(
    items.map(async (it) => {
      const up = await uploadComplaintFile(it.folder, it.blob, it.ext, it.contentType);
      if (!up.ok) throw new Error(up.error);
      onProgress?.(++done, items.length);
      return up.path;
    }),
  );
  const uploaded = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
  const failed = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) return { ok: false, error: failed.reason instanceof Error ? failed.reason.message : 'Unable to upload a file. Check your connection and try again.', uploaded };
  return { ok: true, paths: uploaded };
}
