'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { notifyPickupAssigned } from '@/lib/notifications/complaints';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

/** The Team's two writes (046). Which duty may do what is decided in Postgres; these validate and call with the person's session. */
const id = z.string().uuid();

function refusal(fn: string, error: { code?: string; message: string }): { ok: false; error: string } {
  if (['42501', '22023'].includes(error.code ?? '')) return { ok: false, error: `${error.message}.` };
  console.error(`[ops] ${fn}`, error.message);
  return { ok: false, error: 'Could not save that. Try again.' };
}

function refresh() {
  revalidatePath('/ops');
  revalidatePath('/ops/jobs');
  revalidatePath('/complaints');
  revalidatePath('/', 'layout');
}

const Completion = z.object({ id, note: z.string().trim().max(500, 'Keep the note under 500 characters.') });
export async function completeTask(input: z.input<typeof Completion>): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'ops_staff']);
  if (!auth.ok) return auth;
  const p = Completion.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const { error } = await (await createClient()).rpc('ops_complete_task', { p_id: p.data.id, p_note: p.data.note || null });
  if (error) return refusal('ops_complete_task', error);
  refresh();
  return { ok: true };
}

const Assignment = z
  .object({
    complaintId: id,
    driverId: id.nullable(),
    driverName: z.string().trim().max(120, 'Keep the name under 120 characters.'),
    vehicleNo: z.string().trim().min(1, 'Enter the vehicle number.').max(20, 'Keep the vehicle number under 20 characters.'),
  })
  .refine((v) => v.driverId || v.driverName, 'Pick a driver or type their name.');
export async function assignPickup(input: z.input<typeof Assignment>): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'ops_staff']);
  if (!auth.ok) return auth;
  const p = Assignment.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const { error } = await (await createClient()).rpc('ops_assign_pickup', {
    p_complaint: p.data.complaintId,
    p_driver_id: p.data.driverId,
    p_driver_name: p.data.driverId ? null : p.data.driverName,
    p_vehicle_no: p.data.vehicleNo,
  });
  if (error) return refusal('ops_assign_pickup', error);
  after(() => notifyPickupAssigned(p.data.complaintId));
  refresh();
  return { ok: true };
}
