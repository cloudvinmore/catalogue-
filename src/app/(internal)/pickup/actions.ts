'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { canHandleReturnPickup } from '@/lib/auth/permissions';
import { authorize } from '@/lib/auth/session';
import { notifyReturnPickedUp } from '@/lib/notifications/complaints';
import { rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';
import { INTERNAL_ROLES } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';

const Input = z.object({
  token: z.string().regex(/^[0-9a-f]{48}$/, 'That pickup code is not valid.'),
  photoPath: z.string().regex(/^pickups\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/).nullable(),
});

/**
 * Confirms a return pickup, for the people `canHandleReturnPickup` names. Nothing here reads a price, customer or catalogue
 * row. The database refuses a second confirmation of the same code, but its own role check is only "internal staff, not Digital Marketing".
 */
export async function confirmPickup(input: z.input<typeof Input>): Promise<ActionResult<{ tokenNo: string }>> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  if (!canHandleReturnPickup(auth.profile)) return { ok: false, error: 'Return pickups are confirmed by delivery, dispatch and warehouse staff. Ask dispatch to send a driver.' };
  const p = Input.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  if (!rateLimit(`pickup:${auth.profile.id}`, 20, 60_000).ok) return { ok: false, error: 'Too many attempts. Wait a minute.' };

  const { data, error } = await (await createClient()).rpc('confirm_complaint_pickup', { p_token: p.data.token, p_photo_path: p.data.photoPath });
  if (error) {
    if (['42501', '22023'].includes(error.code ?? '')) return { ok: false, error: `${error.message}.` };
    console.error('[pickup]', error.message);
    return { ok: false, error: 'Could not confirm that. Try again.' };
  }
  // id comes with 047, which also opened the receiving task this alert is about.
  const done = data as { id?: string; token_no: string };
  const complaintId = done.id;
  if (complaintId) after(() => notifyReturnPickedUp(complaintId));
  revalidatePath('/complaints');
  revalidatePath('/pending');
  revalidatePath('/ops');
  revalidatePath('/ops/jobs');
  return { ok: true, data: { tokenNo: done.token_no } };
}
