'use server';

import { revalidatePath } from 'next/cache';
import { authorize, authorizePermission } from '@/lib/auth/session';
import { canAccess } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { CLAIM_BUCKET, CLAIM_TRANSITIONS, claimPathFor, claimReviewSchema, newClaimSchema, type ClaimStatus } from '@/lib/validation/claim';
import type { ActionResult } from '@/lib/utils';

/** Any internal role. Product/colour ids are resolved from the price-free views. */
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
