'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { authorizeDealer } from '@/lib/auth/session';
import { MAX_COMPLAINT_PHOTOS } from '@/lib/complaints/shared';
import { notifyComplaintRegistered } from '@/lib/notifications/complaints';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const PATH = (ext: string) => new RegExp(`^complaints/[0-9a-f-]{36}/[0-9a-f-]{36}\\.${ext}$`);

const Complaint = z
  .object({
    productId: z.string().uuid().nullable(),
    productText: z.string().trim().max(200, 'Keep the product name under 200 characters.').nullable(),
    description: z.string().trim().max(2000, 'Keep the description under 2,000 characters.').nullable(),
    voicePath: z.string().regex(PATH('(m4a|webm)')).nullable(),
    photos: z.array(z.string().regex(PATH('webp'))).max(MAX_COMPLAINT_PHOTOS, `Attach up to ${MAX_COMPLAINT_PHOTOS} photos.`),
  })
  .refine((v) => Boolean(v.description) || Boolean(v.voicePath), { message: 'Describe the problem in words or record a voice note.' });

/**
 * Registers a complaint. The files are already in the dealer's own folder of complaint-media (uploaded from the browser with
 * their session); the database re-checks every path, the product against this firm's catalogue, and the daily limit.
 */
export async function submitComplaint(input: z.input<typeof Complaint>): Promise<ActionResult<{ id: string; tokenNo: string }>> {
  const auth = await authorizeDealer();
  if (!auth.ok) return auth;
  if (!(await dealerComplaintsOpen())) return { ok: false, error: 'Complaint registration is not available.' };
  const parsed = Complaint.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  if (!rateLimit(`dealer-complaint:${auth.profile.id}`, 5, 60_000).ok) return { ok: false, error: 'Too many attempts. Please wait a minute.' };

  const v = parsed.data;
  const { data, error } = await (await createClient()).rpc('dealer_submit_complaint', {
    p_product_id: v.productId,
    p_variant_id: null,
    p_product_text: v.productText || null,
    p_description: v.description || null,
    p_voice_path: v.voicePath,
    p_photos: v.photos,
  });
  if (error) {
    if (['42501', '22023'].includes(error.code ?? '')) return { ok: false, error: `${error.message}.` };
    console.error('[dealer complaint]', error.message);
    return { ok: false, error: 'Unable to register the complaint. Please try again.' };
  }
  revalidatePath('/dealer/complaints');
  const r = data as { id: string; token_no: string };
  after(() => notifyComplaintRegistered(r.id)); // the salesperson hears of it; the dealer does not wait
  return { ok: true, data: { id: r.id, tokenNo: r.token_no } };
}
