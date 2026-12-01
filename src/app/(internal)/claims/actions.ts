'use server';

import { revalidatePath } from 'next/cache';
import { authorize, authorizePermission } from '@/lib/auth/session';
import { canAccess } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  CLAIM_BUCKET,
  CLAIM_TRANSITIONS,
  CLAIM_VIDEO_BUCKET,
  checkClaimVideo,
  claimPathFor,
  claimReviewSchema,
  claimVideoPathFor,
  newClaimSchema,
  type ClaimStatus,
} from '@/lib/validation/claim';
import type { ActionResult } from '@/lib/utils';

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * The clip the browser says it uploaded must really be there, in the caller's own folder, within the size and type limits.
 * Storage already enforces those (bucket limits + RLS); this re-checks what was STORED, not what the browser claims.
 */
async function verifyClaimVideo(supabase: ServerClient, userId: string, path: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!claimVideoPathFor(userId).test(path)) return { ok: false, error: 'The video upload is not valid. Add the video again.' };
  const folder = path.slice(0, path.lastIndexOf('/'));
  const name = path.slice(path.lastIndexOf('/') + 1);
  const { data, error } = await supabase.storage.from(CLAIM_VIDEO_BUCKET).list(folder, { search: name, limit: 5 });
  const stored = !error ? data?.find((o) => o.name === name) : undefined;
  if (!stored) return { ok: false, error: 'The video did not finish uploading. Add it again.' };
  const meta = (stored.metadata ?? {}) as { size?: number; mimetype?: string };
  const check = checkClaimVideo({ type: String(meta.mimetype ?? ''), size: Number(meta.size ?? 0) });
  return check.ok ? { ok: true } : { ok: false, error: check.error };
}

/** Anyone with log_claims. Product/colour ids are resolved from the price-free views (a colour SKU from the name picker gives both). */
export async function createClaim(input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok) return auth;
  const parsed = newClaimSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const c = parsed.data;

  // Customer data is sales/admin only: a warehouse claim stays customer-free whatever the browser sent.
  let customerId: string | null = null;
  if (c.customer_id && canAccess(auth.profile, 'manage_customers')) {
    const check = await (await createClient()).from('customers').select('id').eq('id', c.customer_id).maybeSingle();
    if (!check.data) return { ok: false, error: 'That customer was not found.' };
    customerId = check.data.id;
  }

  const own = claimPathFor(auth.profile.id);
  if (!c.photos.every((p) => own.test(p))) return { ok: false, error: 'Photo upload is not valid. Take the photos again.' };

  const supabase = await createClient();
  if (c.video_path) {
    const video = await verifyClaimVideo(supabase, auth.profile.id, c.video_path);
    if (!video.ok) return video;
  }

  const { data: variant } = await supabase.from('product_variants_public').select('id, product_id').eq('variant_sku', c.sku).maybeSingle();
  let productId = variant?.product_id ?? null;
  if (!productId) {
    const { data: product } = await supabase.from('products_public').select('id').eq('sku_code', c.sku).maybeSingle();
    productId = product?.id ?? null;
  }

  const { data, error } = await supabase
    .from('damage_claims')
    .insert({
      product_id: productId,
      variant_id: variant?.id ?? null,
      customer_id: customerId,
      sku_scanned: c.sku,
      claim_type: c.claim_type,
      photos: c.photos,
      video_path: c.video_path ?? null,
      notes: c.notes || null,
      status: 'OPEN',
      logged_by: auth.profile.id,
    })
    .select('id')
    .single();
  if (error || !data) return { ok: false, error: error?.message ?? 'Could not save the claim.' };

  revalidatePath('/claims');
  revalidatePath('/admin/claims');
  return { ok: true, data: { id: data.id } };
}

/**
 * Remove photos the caller uploaded for a claim they abandoned (removed a photo, or left).
 * Staff have no storage delete policy on purpose (submitted evidence must stay), so this runs
 * with the service role and only deletes the caller's own paths that no claim references.
 */
export async function discardClaimPhotos(paths: string[]): Promise<ActionResult> {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok) return auth;
  const own = claimPathFor(auth.profile.id);
  const candidates = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && own.test(p)).slice(0, 8);
  if (candidates.length === 0) return { ok: true };

  const admin = createAdminClient();
  const { data } = await admin.from('damage_claims').select('photos').overlaps('photos', candidates);
  const referenced = new Set((data ?? []).flatMap((r) => (r.photos as string[]) ?? []));
  const removable = candidates.filter((p) => !referenced.has(p));
  if (removable.length) await admin.storage.from(CLAIM_BUCKET).remove(removable);
  return { ok: true };
}

/** Same as discardClaimPhotos for the optional clip: only the caller's own path, only when no claim references it. */
export async function discardClaimVideo(path: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok) return auth;
  if (typeof path !== 'string' || !claimVideoPathFor(auth.profile.id).test(path)) return { ok: true };

  const admin = createAdminClient();
  const { data } = await admin.from('damage_claims').select('id').eq('video_path', path).limit(1);
  if (!data?.length) await admin.storage.from(CLAIM_VIDEO_BUCKET).remove([path]);
  return { ok: true };
}

export async function reviewClaim(input: unknown): Promise<ActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return auth;
  const parsed = claimReviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const r = parsed.data;

  const supabase = await createClient();
  const { data: current } = await supabase.from('damage_claims').select('status').eq('id', r.id).maybeSingle();
  if (!current) return { ok: false, error: 'Claim not found.' };
  const from = current.status as ClaimStatus;
  if (r.status !== from && !CLAIM_TRANSITIONS[from].includes(r.status)) {
    return { ok: false, error: `A claim cannot move from ${from} to ${r.status}.` };
  }

  const { error } = await supabase
    .from('damage_claims')
    .update({ status: r.status, resolution_note: r.resolution_note || null })
    .eq('id', r.id);
  if (error) return { ok: false, error: error.message };

  revalidatePath('/admin/claims');
  return { ok: true };
}
