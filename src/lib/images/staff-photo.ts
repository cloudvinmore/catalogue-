'use client';

import { compressToWebp } from '@/lib/images/compress';
import { PORTRAIT_H } from '@/lib/images/portrait-crop';
import { getBrowserClient } from '@/lib/supabase/client';

/**
 * A portrait under 150 KB. The long side may be 750 px: the cropper's 4:5 output is 600 x 750, and a lower limit would shrink it
 * to 480 x 600 (below 300 DPI on the printed card). Some browsers cannot encode WebP and hand back PNG or JPEG: `type` says what it is.
 */
async function encodePortrait(file: File | Blob) {
  const blob = await compressToWebp(file, { maxDimension: PORTRAIT_H, targetMB: 0.14 });
  const type = ['image/jpeg', 'image/png'].includes(blob.type) ? blob.type : 'image/webp';
  return { blob, type };
}

async function put(path: string, blob: Blob, type: string): Promise<string | null> {
  const { error } = await (await getBrowserClient()).storage.from('staff-avatars').upload(path, blob, { contentType: type, cacheControl: '31536000', upsert: false });
  return error ? null : path;
}

/** Uploads a portrait into that person's folder with the caller's session (RLS decides who may). */
export async function uploadStaffPhoto(personId: string, file: File | Blob): Promise<string | null> {
  const { blob, type } = await encodePortrait(file);
  return put(`${personId}/${Date.now()}.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`, blob, type);
}

/** A dealer team login's photo, into the folder the database named for them (038), with the dealer's own session. */
export async function uploadDealerPhoto(folder: string, file: File | Blob): Promise<string | null> {
  const { blob, type } = await encodePortrait(file);
  return put(`${folder}/${Date.now()}.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`, blob, type);
}

/** A dealer firm's logo (038). Kept larger than a portrait: it is shown whole, and lettering has to stay sharp. */
export async function uploadDealerLogo(orgId: string, file: File | Blob): Promise<string | null> {
  const blob = await compressToWebp(file, { maxDimension: 800, targetMB: 0.3 });
  const type = ['image/jpeg', 'image/png'].includes(blob.type) ? blob.type : 'image/webp';
  return put(`dealer-logos/${orgId}/${Date.now()}.${type === 'image/jpeg' ? 'jpg' : type.slice(6)}`, blob, type);
}

/** The portrait of a person who has no account yet. The database expects this exact name; the content type says what is in it. */
export async function uploadRequestPhoto(requestId: string, file: File | Blob): Promise<string | null> {
  const { blob, type } = await encodePortrait(file);
  return put(`requests/${requestId}.webp`, blob, type);
}
