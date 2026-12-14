'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { authorize, authorizePermission } from '@/lib/auth/session';
import { COMPLAINT_DECISIONS, MAX_COMPLAINT_PHOTOS, RECOMMENDATIONS } from '@/lib/complaints/shared';
import { notifyComplaintDecided, notifyComplaintInspected } from '@/lib/notifications/complaints';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

/**
 * Staff side of a complaint. Who may do what is decided in Postgres (the firm's own salesperson or an approver inspects;
 * only approvers decide and close). These actions validate the input, then call the RPC with the person's own session.
 */
const id = z.string().uuid();
const message = z.string().trim().max(500, 'Keep the message under 500 characters.').optional();

async function call(fn: string, args: Record<string, unknown>): Promise<ActionResult> {
  const { error } = await (await createClient()).rpc(fn, args);
  if (error) {
    if (['42501', '22023'].includes(error.code ?? '')) return { ok: false, error: `${error.message}.` };
    console.error(`[complaints] ${fn}`, error.message);
    return { ok: false, error: 'Could not save that. Try again.' };
  }
  revalidatePath('/complaints');
  revalidatePath('/pending');
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function acknowledgeComplaint(complaintId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!id.safeParse(complaintId).success) return { ok: false, error: 'That complaint was not found.' };
  return call('sales_acknowledge_complaint', { p_id: complaintId });
}

const Inspection = z.object({
  id,
  recommendation: z.enum(RECOMMENDATIONS),
  notes: z.string().trim().max(2000, 'Keep the notes under 2,000 characters.'),
  photos: z.array(z.string().regex(/^inspections\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/)).max(MAX_COMPLAINT_PHOTOS),
});
export async function submitInspection(input: z.input<typeof Inspection>): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const p = Inspection.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const result = await call('sales_submit_inspection', { p_id: p.data.id, p_recommendation: p.data.recommendation, p_notes: p.data.notes || null, p_photos: p.data.photos });
  if (result.ok) after(() => notifyComplaintInspected(p.data.id, { id: auth.profile.id, name: auth.profile.full_name }));
  return result;
}

const Decision = z.discriminatedUnion('outcome', [
  z.object({ id, outcome: z.literal('APPROVE'), decision: z.enum(COMPLAINT_DECISIONS), message }),
  z.object({ id, outcome: z.literal('REJECT'), message }),
]);
export async function decideComplaint(input: z.input<typeof Decision>): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  const p = Decision.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const result = await call('office_decide_complaint', { p_id: p.data.id, p_outcome: p.data.outcome, p_decision: p.data.outcome === 'APPROVE' ? p.data.decision : null, p_message: p.data.message || null });
  if (result.ok) after(() => notifyComplaintDecided(p.data.id, auth.profile.id));
  return result;
}

export async function closeComplaint(input: { id: string; message?: string }): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  const p = z.object({ id, message }).safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  return call('office_close_complaint', { p_id: p.data.id, p_message: p.data.message || null });
}
