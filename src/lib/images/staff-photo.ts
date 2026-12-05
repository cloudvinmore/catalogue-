'use client';

import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';

/** A portrait at 600 px, under 150 KB. Some browsers cannot encode WebP and hand back PNG or JPEG: `type` says what it is. */
async function encodePortrait(file: File | Blob) {
  const blob = await compressToWebp(file, { maxDimension: 600, targetMB: 0.14 });
  const type = ['image/jpeg', 'image/png'].includes(blob.type) ? blob.type : 'image/webp';
  return { blob, type };
}

async function put(path: string, blob: Blob, type: string): Promise<string | null> {
  const { error } = await getBrowserClient().storage.from('staff-avatars').upload(path, blob, { contentType: type });
  return error ? null : path;
}

/** Uploads a portrait into that person's folder with the caller's session (RLS decides who may). */
export async function uploadStaffPhoto(personId: string, file: File | Blob): Promise<string | null> {
  const { blob, type } = await encodePortrait(file);
  return put(`${personId}/${Date.now()}.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`, blob, type);
}

/** The portrait of a person who has no account yet. The database expects this exact name; the content type says what is in it. */
export async function uploadRequestPhoto(requestId: string, file: File): Promise<string | null> {
  const { blob, type } = await encodePortrait(file);
  return put(`requests/${requestId}.webp`, blob, type);
}
