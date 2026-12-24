'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { authorize } from '@/lib/auth/session';
import { notifyCreditNoteDone, notifyCreditNoteNeeded, notifyPickupAssigned, notifyReturnTriageReady } from '@/lib/notifications/complaints';
import { TRIAGE_BUCKETS } from '@/lib/ops/triage';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

/** Operations writes (046, 047). Which duty may do what is decided in Postgres; these validate and call with the person's session. */
const id = z.string().uuid();

function refusal(fn: string, error: { code?: string; message: string }): { ok: false; error: string } {
  return { ok: false, error: dbMessage(error, undefined, `ops ${fn}`) };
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
  const { data, error } = await (await createClient()).rpc('ops_complete_task', { p_id: p.data.id, p_note: p.data.note || null });
  if (error) return refusal('ops_complete_task', error);
  // The last task of a ticket can open the accounts task, or close a ticket whose credit note was already recorded (047).
  const done = data as { complaint_id: string; credit?: boolean; closed?: boolean };
  if (done.credit) after(() => notifyCreditNoteNeeded(done.complaint_id));
  if (done.closed) after(() => notifyCreditNoteDone(done.complaint_id, true));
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
  .refine((v) => v.driverId || v.driverName, 'Select a driver or enter a name.');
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

const Triage = z.object({
  complaintId: id,
  bucket: z.enum(TRIAGE_BUCKETS, { message: 'Select the outcome.' }),
  note: z.string().trim().max(500, 'Keep the note under 500 characters.'),
});

/** Receiving: what should happen to a returned item. The warehouse manager confirms it. */
export async function recommendTriage(input: z.input<typeof Triage>): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'ops_staff']);
  if (!auth.ok) return auth;
  const p = Triage.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const { data, error } = await (await createClient()).rpc('ops_recommend_triage', { p_complaint_id: p.data.complaintId, p_bucket: p.data.bucket, p_note: p.data.note || null });
  if (error) return refusal('ops_recommend_triage', error);
  // The warehouse is told once: saving the same choice again is not news (063 says so; before it, every save counts).
  if ((data as { changed?: boolean }).changed !== false) after(() => notifyReturnTriageReady(p.data.complaintId, auth.profile.id));
  refresh();
  return { ok: true };
}

/** Warehouse manager: the final bucket. The dealer is shown only that the item was received. */
export async function confirmTriage(input: z.input<typeof Triage>): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'ops_staff']);
  if (!auth.ok) return auth;
  const p = Triage.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const { data, error } = await (await createClient()).rpc('ops_confirm_triage', { p_complaint_id: p.data.complaintId, p_bucket: p.data.bucket, p_note: p.data.note || null });
  if (error) return refusal('ops_confirm_triage', error);
  if ((data as { credit: boolean }).credit) after(() => notifyCreditNoteNeeded(p.data.complaintId));
  refresh();
  return { ok: true };
}

const CreditNote = z.object({
  complaintId: id,
  reference: z.string().trim().min(1, 'Enter the credit note number.').max(60, 'Keep the number under 60 characters.'),
});

/** Accounts: the credit note's number (never an amount). Closes the ticket unless other work on it is still open. */
export async function recordCreditNote(input: z.input<typeof CreditNote>): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'ops_staff']);
  if (!auth.ok) return auth;
  const p = CreditNote.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const { data, error } = await (await createClient()).rpc('ops_record_credit_note', { p_complaint_id: p.data.complaintId, p_credit_note_ref: p.data.reference });
  if (error) return refusal('ops_record_credit_note', error);
  const closed = (data as { closed: boolean }).closed;
  after(() => notifyCreditNoteDone(p.data.complaintId, closed));
  refresh();
  return { ok: true };
}
