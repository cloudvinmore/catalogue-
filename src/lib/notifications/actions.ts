'use server';

import { z } from 'zod';
import { getSessionProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

/** Opening a complaint reads its alerts. The person's own session: row security keeps it to their own rows. */
export async function markNotificationsRead(entityId: string): Promise<void> {
  const profile = await getSessionProfile();
  if (!profile || !z.string().uuid().safeParse(entityId).success) return;
  const { error } = await (await createClient())
    .from('user_notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('profile_id', profile.id)
    .eq('entity_id', entityId)
    .is('read_at', null);
  if (error) console.error('[notify] mark read', error.message);
}
