'use client';

import { COMPLAINT_BUCKET } from '@/lib/complaints/shared';
import { getBrowserClient } from '@/lib/supabase/client';

export type UploadFolder = 'complaints' | 'inspections' | 'pickups';

/**
 * Uploads one file to complaint-media from the browser with the person's own session (the storage policy allows only
 * <folder>/<their id>/…). The server re-checks every path it is handed. Returns the path, or an error to show.
 */
export async function uploadComplaintFile(folder: UploadFolder, blob: Blob, ext: 'webp' | 'm4a' | 'webm', contentType: string): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const supabase = getBrowserClient();
  const { data } = await supabase.auth.getUser();
  if (!data.user) return { ok: false, error: 'Your session has ended. Sign in again.' };
  const path = `${folder}/${data.user.id}/${crypto.randomUUID()}.${ext}`;
  const { error } = await supabase.storage.from(COMPLAINT_BUCKET).upload(path, blob, { contentType, cacheControl: '3600', upsert: false });
  if (error) return { ok: false, error: 'A file could not be uploaded. Check the connection and try again.' };
  return { ok: true, path };
}

export async function removeComplaintFiles(paths: string[]) {
  if (paths.length) await getBrowserClient().storage.from(COMPLAINT_BUCKET).remove(paths);
}
