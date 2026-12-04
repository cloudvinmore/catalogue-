'use client';

import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';

/** Shrinks a portrait (600 px, under 150 KB) and uploads it into that person's folder with the caller's session (RLS decides). */
export async function uploadStaffPhoto(personId: string, file: File): Promise<string | null> {
  const blob = await compressToWebp(file, { maxDimension: 600, targetMB: 0.14 });
  // Some browsers cannot encode WebP and hand back PNG or JPEG: name and label it as what it is.
  const type = ['image/jpeg', 'image/png'].includes(blob.type) ? blob.type : 'image/webp';
  const path = `${personId}/${Date.now()}.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`;
  const { error } = await getBrowserClient().storage.from('staff-avatars').upload(path, blob, { contentType: type });
  return error ? null : path;
}
