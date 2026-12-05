import { removeMedia } from '@/lib/storage-urls';
import 'server-only';
import { getSessionProfile } from '@/lib/auth/session';
import { z } from 'zod';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

export const PHOTO_LOCKED = 'ID photos are managed by the Graphics & Digital Marketing team.';

const cardChangeSchema = z.strictObject({
  avatar_path: z.string().max(200).nullable().optional(),
  show_phone_on_card: z.boolean().optional(),
});

/**
 * Photo and phone opt-in for one person, written with the CALLER'S session: RLS decides whose row (owner, or own team) and
 * a trigger keeps the photo in that person's folder. The caller must already have checked who `id` is. Only the owner may
 * change a photo this way (Graphics use the studio); a manager's console passes the phone choice alone.
 */
export async function writeCardChange(id: string, input: unknown, leaderId?: string): Promise<ActionResult> {
  const parsed = cardChangeSchema.safeParse(input);
  if (!parsed.success || !z.string().uuid().safeParse(id).success) return { ok: false, error: 'That change is not valid.' };
  const change = parsed.data;
  if (change.avatar_path && !change.avatar_path.startsWith(`${id}/`)) return { ok: false, error: 'That photo is not valid.' };

  if (change.avatar_path !== undefined && (await getSessionProfile())?.role !== 'super_admin') return { ok: false, error: PHOTO_LOCKED };

  const supabase = await createClient();
  const { data: before } = await supabase.from('profiles').select('avatar_path').eq('id', id).maybeSingle();
  let update = supabase.from('profiles').update(change).eq('id', id);
  if (leaderId) update = update.eq('manager_id', leaderId);
  const { data, error } = await update.select('id');
  if (error || !data?.length) {
    if (change.avatar_path) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [change.avatar_path]);
    return { ok: false, error: error?.message ?? 'You cannot change that person.' };
  }
  const old = before?.avatar_path;
  if (change.avatar_path !== undefined && old && old !== change.avatar_path) await removeMedia(supabase, STAFF_AVATAR_BUCKET, [old]);
  return { ok: true };
}

/** A new card link (the old QR stops opening). rotate_id_card_token allows the owner or the person's direct manager only. */
export async function rotateCardToken(id: string): Promise<ActionResult> {
  if (!z.string().uuid().safeParse(id).success) return { ok: false, error: 'That change is not valid.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('rotate_id_card_token', { p_id: id });
  return error ? { ok: false, error: 'The card link was not replaced.' } : { ok: true };
}
