'use server';

import { removeMedia } from '@/lib/storage-urls';
import { revalidatePath } from 'next/cache';
import { authorizeStaffPhotos } from '@/lib/auth/session';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { createClient } from '@/lib/supabase/server';
import { staffMediaSchema } from '@/lib/validation/employee';
import type { ActionResult } from '@/lib/utils';

/**
 * Photo and card details for one non-owner person, with the caller's own session: update_staff_media_profile (016) is the
 * gate and writes six columns only. A new photo is already uploaded; whichever file ends up unused is removed here.
 */
export async function saveStaffMedia(input: unknown): Promise<ActionResult> {
  const auth = await authorizeStaffPhotos();
  if (!auth.ok) return auth;
  const parsed = staffMediaSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the form.' };
  const s = parsed.data;
  if (s.avatar_path && !s.avatar_path.startsWith(`${s.id}/`)) return { ok: false, error: 'That photo is not valid.' };

  const supabase = await createClient();
  const { data: previous, error } = await supabase.rpc('update_staff_media_profile', {
    p_target_id: s.id,
    p_full_name: s.full_name,
    p_designation: s.designation,
    p_organisation: s.organisation,
    p_phone: s.phone,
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
    return { ok: false, error: error.code === '22023' ? error.message : 'Those details were not saved.' };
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
