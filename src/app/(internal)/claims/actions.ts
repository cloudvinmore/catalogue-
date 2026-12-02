'use server';

import { revalidatePath } from 'next/cache';
import { authorize, authorizePermission } from '@/lib/auth/session';
import { isLockedStatus, type OrderStatus } from '@/lib/orders-shared';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import {
  CLAIM_BUCKET,
  CLAIM_TRANSITIONS,
  CLAIM_VIDEO_BUCKET,
  MAX_CLAIM_VIDEO_BYTES,
  claimPathFor,
  claimReviewSchema,
  claimVideoPathFor,
  newClaimSchema,
  type ClaimStatus,
  type NewClaimInput,
} from '@/lib/validation/claim';

export type ClaimActionResult = { ok: true; id?: string } | { ok: false; error: string };

/**
 * Logs a return / damage claim strictly linked to a delivered PI order item (`order_id` + `order_item_id`).
 * Validates delivery status, item membership, SKU match, quantity cap, and uploaded evidence on the server
 * (and PostgreSQL triggers/RLS enforce the exact same invariants).
 */
export async function createClaim(raw: NewClaimInput): Promise<ClaimActionResult> {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok) return { ok: false, error: auth.error };

  const parsed = newClaimSchema.safeParse(raw);
  if (!parsed.success) {
    return { ok: false, error: parsed.error.issues[0]?.message ?? 'Please check the claim details.' };
  }
  const c = parsed.data;
  const uid = auth.profile.id;

  const photoRe = claimPathFor(uid);
  if (c.photos.some((p) => !photoRe.test(p))) {
    return { ok: false, error: 'Every photo must be uploaded by your own session.' };
  }

  const admin = createAdminClient();
  let verifiedVideo: string | undefined;
  if (c.video_path) {
    if (!claimVideoPathFor(uid).test(c.video_path)) {
      return { ok: false, error: 'Invalid video evidence path.' };
    }
    const fileName = c.video_path.split('/').pop() ?? '';
    const { data: listed, error: listErr } = await admin.storage.from(CLAIM_VIDEO_BUCKET).list(`claims/${uid}`, { search: fileName, limit: 5 });
    const entry = (listed ?? []).find((f) => f.name === fileName);
    const size = Number((entry?.metadata as { size?: number } | undefined)?.size ?? 0);
    if (listErr || !entry || size <= 0 || size > MAX_CLAIM_VIDEO_BYTES) {
      return { ok: false, error: 'That video did not finish uploading. Remove it and attach it again.' };
    }
    verifiedVideo = c.video_path;
  }

  // Validate the delivered order and item server-side without ever exposing prices to the caller.
  const [{ data: ord }, { data: item }] = await Promise.all([
    admin.from('orders_quotes').select('id, customer_id, status, delivered_at').eq('id', c.order_id).maybeSingle(),
    admin.from('order_items').select('id, order_id, product_id, variant_id, sku_snapshot, requested_qty, verified_qty').eq('id', c.order_item_id).eq('order_id', c.order_id).maybeSingle(),
  ]);

  if (!ord) {
    return { ok: false, error: 'That order was not found.' };
  }
  if (!ord.delivered_at || !isLockedStatus(ord.status as OrderStatus)) {
    return { ok: false, error: 'Claims can only be logged for an order that has been locked and marked delivered.' };
  }
  if (c.customer_id && c.customer_id !== ord.customer_id) {
    return { ok: false, error: 'Selected customer does not match the delivered order.' };
  }
  if (!item) {
    return { ok: false, error: 'The selected item does not belong to that delivered order.' };
  }
  const deliveredQty = Number(item.verified_qty ?? item.requested_qty ?? 0);
  if (!(deliveredQty > 0)) {
    return { ok: false, error: 'That order item had zero delivered quantity and cannot be claimed.' };
  }
  if (c.quantity > deliveredQty) {
    return { ok: false, error: `Claim quantity (${c.quantity}) cannot exceed delivered quantity (${deliveredQty}).` };
  }
  const itemSku = String(item.sku_snapshot ?? '').toUpperCase();
  if (c.sku && c.sku !== itemSku) {
    return { ok: false, error: 'Selected SKU does not match the delivered order item.' };
  }

  const supabase = await createClient();
  const { data, error } = await supabase
    .from('damage_claims')
    .insert({
      order_id: ord.id,
      order_item_id: item.id,
      customer_id: ord.customer_id,
      product_id: item.product_id,
      variant_id: item.variant_id,
      sku_scanned: itemSku,
      quantity: c.quantity,
      claim_type: c.claim_type,
      photos: c.photos,
      ...(verifiedVideo ? { video_path: verifiedVideo } : {}),
      notes: c.notes || null,
    })
    .select('id')
    .single();

  if (error || !data) {
    return { ok: false, error: error?.code === 'P0001' ? error.message : 'Could not save this claim. Check that the order is delivered and try again.' };
  }

  revalidatePath('/claims');
  revalidatePath('/admin/claims');
  revalidatePath('/orders');
  revalidatePath(`/orders/${ord.id}`);
  revalidatePath(`/customers/${ord.customer_id}`);

  return { ok: true, id: data.id as string };
}

/** Deletes abandoned photo uploads from the signed-in user's folder (never deletes files referenced by a saved claim). */
export async function discardClaimPhotos(paths: string[]): Promise<void> {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok || !paths.length) return;
  const re = claimPathFor(auth.profile.id);
  const candidates = paths.filter((p) => re.test(p)).slice(0, 10);
  if (!candidates.length) return;

  const admin = createAdminClient();
  const { data } = await admin.from('damage_claims').select('photos').overlaps('photos', candidates);
  const used = new Set((data ?? []).flatMap((r) => (r.photos as string[]) ?? []));
  const unused = candidates.filter((p) => !used.has(p));
  if (unused.length) await admin.storage.from(CLAIM_BUCKET).remove(unused);
}

/** Deletes an abandoned video upload from the signed-in user's folder when not referenced by a saved claim. */
export async function discardClaimVideo(path: string): Promise<void> {
  const auth = await authorizePermission('log_claims');
  if (!auth.ok || !path || !claimVideoPathFor(auth.profile.id).test(path)) return;
  const admin = createAdminClient();
  const { data } = await admin.from('damage_claims').select('id').eq('video_path', path).limit(1);
  if ((data ?? []).length === 0) {
    await admin.storage.from(CLAIM_VIDEO_BUCKET).remove([path]);
  }
}

/** Super admin only: update claim status and/or resolution note. */
export async function reviewClaim(raw: { id: string; status: ClaimStatus; resolution_note: string }): Promise<ClaimActionResult> {
  const auth = await authorize(['super_admin']);
  if (!auth.ok) return { ok: false, error: auth.error };

  const parsed = claimReviewSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'Invalid review input.' };
  const r = parsed.data;

  const supabase = await createClient();
  const { data: current } = await supabase.from('damage_claims').select('status, order_id, customer_id').eq('id', r.id).maybeSingle();
  if (!current) return { ok: false, error: 'Claim not found.' };

  const curStatus = current.status as ClaimStatus;
  if (r.status !== curStatus && !CLAIM_TRANSITIONS[curStatus].includes(r.status)) {
    return { ok: false, error: `Cannot move a claim from ${curStatus} to ${r.status}.` };
  }

  const { error } = await supabase
    .from('damage_claims')
    .update({ status: r.status, resolution_note: r.resolution_note || null })
    .eq('id', r.id);
  if (error) return { ok: false, error: 'Could not update claim status.' };

  revalidatePath('/admin/claims');
  revalidatePath('/claims');
  if (current.order_id) revalidatePath(`/orders/${current.order_id}`);
  if (current.customer_id) revalidatePath(`/customers/${current.customer_id}`);

  return { ok: true };
}
