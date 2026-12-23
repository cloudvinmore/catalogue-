'use server';

import { removeMedia } from '@/lib/storage-urls';
import { z } from 'zod';
import { revalidatePath } from 'next/cache';
import { authorizeStaffPhotos } from '@/lib/auth/session';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { createClient } from '@/lib/supabase/server';
import { staffMediaSchema } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/**
 * Photo and card details for one non-owner person, with the caller's own session: update_staff_media_profile (016) is the
 * gate and writes six columns only. A new photo is already uploaded; whichever file ends up unused is removed here.
 */
export async function saveStaffMedia(input: unknown): Promise<ActionResult> {
  const auth = await authorizeStaffPhotos();
  if (!auth.ok) return auth;
  const parsed = staffMediaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  const s = parsed.data;
  if (s.avatar_path && !s.avatar_path.startsWith(`${s.id}/`)) return { ok: false, error: 'That photo is not valid.' };

  const supabase = await createClient();
  let phone: string | null = s.phone;
  if (s.keep_phone) {
    const { data, error: readError } = await supabase.rpc('list_staff_for_media');
    const stored = (data as { id: string; phone: string | null }[] | null)?.find((r) => r.id === s.id);
    // Without the stored number a save would erase it.
    if (readError || !stored) return { ok: false, error: 'Unable to save these details. Please try again.' };
    phone = stored.phone;
  }
  const { data: previous, error } = await supabase.rpc('update_staff_media_profile', {
    p_target_id: s.id,
    p_full_name: s.full_name,
    p_designation: s.designation,
    p_organisation: s.organisation,
    p_phone: phone,
    p_show_phone_on_card: s.show_phone_on_card,
    p_avatar_path: s.avatar_path,
  });
  if (error) {
    // The browser uploads before saving, so a refused save must not leave the new file behind. The current photo stays.
    if (s.avatar_path) {
      const { data: list } = await supabase.rpc('list_staff_for_media');
      const current = (list as { id: string; avatar_path: string | null }[] | null)?.find((r) => r.id === s.id);
      if (current && current.avatar_path !== s.avatar_path) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [s.avatar_path]);
    }
    return { ok: false, error: dbMessage(error, 'Unable to save these details. Please try again.', 'staff media') };
  }
  const old = previous as string | null;
  if (old && old !== s.avatar_path) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [old]);
  revalidatePath('/', 'layout'); // the Pending count and list move with the photo
  revalidatePath('/team');
  revalidatePath('/pending');
  revalidatePath('/admin/staff-media');
  revalidatePath('/admin/employees');
  revalidatePath('/');
  return { ok: true };
}

const Branding = z.object({
  orgId: z.uuid(),
  logoPath: z.string().max(300).nullable(),
  city: z.string().trim().max(80, 'Use at most 80 characters for the city'),
  address: z.string().trim().max(300, 'Use at most 300 characters for the address'),
});

/**
 * A dealer firm's logo, city and address, with the caller's own session: marketing_update_dealer_branding (038) is the gate
 * and writes those three only. A new logo is already uploaded; whichever file ends up unused is removed here.
 */
export async function saveDealerBranding(input: z.input<typeof Branding>): Promise<ActionResult> {
  const auth = await authorizeStaffPhotos();
  if (!auth.ok) return auth;
  const parsed = Branding.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const b = parsed.data;
  if (b.logoPath && !b.logoPath.startsWith(`dealer-logos/${b.orgId}/`)) return { ok: false, error: 'That logo file is not valid.' };

  const supabase = await createClient();
  const { data: previous, error } = await supabase.rpc('marketing_update_dealer_branding', {
    p_org_id: b.orgId,
    p_logo_path: b.logoPath,
    p_city: b.city,
    p_address: b.address,
  });
  if (error) {
    // The browser uploads before saving: a refused save must not leave a new file behind. The current logo stays.
    if (b.logoPath) {
      const { data: list } = await supabase.rpc('marketing_list_dealer_firms');
      const current = (list as { id: string; logo_path: string | null }[] | null)?.find((f) => f.id === b.orgId);
      if (current && current.logo_path !== b.logoPath) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [b.logoPath]);
    }
    return { ok: false, error: dbMessage(error, 'Unable to save these details. Please try again.', 'dealer logos') };
  }
  const old = previous as string | null;
  if (old && old !== b.logoPath) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [old]);
  revalidatePath('/', 'layout'); // the Pending count follows
  return { ok: true };
}
