'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { authorize, authorizePermission } from '@/lib/auth/session';
import { CHARGE_MODES, COMPLAINT_DECISIONS, MAX_COMPLAINT_PHOTOS, PRIORITIES, RECOMMENDATIONS, SERVICE_LOCATIONS, SERVICE_MODES } from '@/lib/complaints/shared';
import { notifyComplaintDecided, notifyComplaintInspected, notifyComplaintRegistered, notifyOpsTasks } from '@/lib/notifications/complaints';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

/**
 * Staff side of a complaint. Who may do what is decided in Postgres (the firm's own salesperson or an approver inspects;
 * only approvers decide and close). These actions validate the input, then call the RPC with the person's own session.
 */
const id = z.string().uuid();
const message = z.string().trim().max(500, 'Keep the message under 500 characters.').optional();
const cost = z.number('Enter the cost as a number.').min(0, 'The cost cannot be below zero.').max(99_999_999, 'Check the cost.').nullable();
const priority = z.enum(PRIORITIES);
const serviceLocation = z.enum(SERVICE_LOCATIONS).nullable();

const media = (ext: string) => z.string().regex(new RegExp(`^complaints/[0-9a-f-]{36}/[0-9a-f-]{36}\\.(${ext})$`));
const Registration = z
  .object({
    orgId: id,
    productId: id.nullable(),
    productText: z.string().trim().max(200, 'Keep the product name under 200 characters.'),
    description: z.string().trim().max(2000, 'Keep the description under 2,000 characters.'),
    voicePath: media('m4a|webm').nullable(),
    photos: z.array(media('webp')).max(MAX_COMPLAINT_PHOTOS),
  })
  .refine((v) => v.productId || v.productText, 'Pick the product or type its name.')
  .refine((v) => v.description || v.voicePath, 'Describe the problem in words or record a voice note.');

/** Stage 1: a colleague registers a complaint for a dealer. Postgres checks that the dealer is theirs to work. */
export async function registerComplaintForDealer(input: z.input<typeof Registration>): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const p = Registration.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const { data, error } = await (await createClient()).rpc('sales_register_complaint', {
    p_org: p.data.orgId,
    p_product_id: p.data.productId,
    p_variant_id: null,
    p_product_text: p.data.productId ? null : p.data.productText,
    p_description: p.data.description || null,
    p_voice_path: p.data.voicePath,
    p_photos: p.data.photos,
  });
  if (error) {
    if (['42501', '22023'].includes(error.code ?? '')) return { ok: false, error: `${error.message.replace(/\.$/, '')}.` };
    console.error('[complaints] sales_register_complaint', error.message);
    return { ok: false, error: 'Could not register the complaint. Try again.' };
  }
  const newId = (data as { id: string }).id;
  after(() => notifyComplaintRegistered(newId, auth.profile.id));
  revalidatePath('/complaints');
  revalidatePath('/pending');
  revalidatePath('/', 'layout');
  return { ok: true, data: { id: newId } };
}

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
  priority,
  serviceLocation,
  estimatedCost: cost,
  photos: z.array(z.string().regex(/^inspections\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.webp$/)).max(MAX_COMPLAINT_PHOTOS),
});
export async function submitInspection(input: z.input<typeof Inspection>): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const p = Inspection.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const result = await call('sales_submit_inspection', { p_id: p.data.id, p_recommendation: p.data.recommendation, p_notes: p.data.notes || null, p_photos: p.data.photos, p_priority: p.data.priority, p_service_location: p.data.serviceLocation, p_estimated_cost: p.data.estimatedCost });
  if (result.ok) after(() => notifyComplaintInspected(p.data.id, { id: auth.profile.id, name: auth.profile.full_name }));
  return result;
}

const overrides = {
  priority,
  serviceLocation,
  officeNote: z.string().trim().max(1000, 'Keep the office note under 1,000 characters.'),
};
const Decision = z.discriminatedUnion('outcome', [
  z
    .object({
      id,
      outcome: z.literal('APPROVE'),
      decision: z.enum(COMPLAINT_DECISIONS),
      message,
      serviceMode: z.enum(SERVICE_MODES).nullable(),
      chargeMode: z.enum(CHARGE_MODES).nullable(),
      approvedCost: cost,
      creditRequired: z.boolean(),
      ...overrides,
    })
    .refine((v) => v.decision !== 'REPAIR_SERVICE' || v.serviceMode, 'Pick On-site or Off-site.')
    .refine((v) => (v.decision !== 'REPAIR_SERVICE' && v.decision !== 'SPARE_SUPPLY') || v.chargeMode, 'Pick FOC (Free of Charge) or Paid.'),
  z.object({ id, outcome: z.literal('REJECT'), message, ...overrides }),
]);
export async function decideComplaint(input: z.input<typeof Decision>): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  const p = Decision.safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  const d = p.data;
  const approval = d.outcome === 'APPROVE' ? d : null;
  const result = await call('office_decide_complaint', {
    p_id: d.id,
    p_outcome: d.outcome,
    p_decision: approval?.decision ?? null,
    p_message: d.message || null,
    p_service_mode: approval?.serviceMode ?? null,
    p_charge_mode: approval?.chargeMode ?? null,
    p_priority: d.priority,
    p_service_location: d.serviceLocation,
    p_approved_cost: approval?.approvedCost ?? null,
    p_credit_required: approval?.creditRequired ?? false,
    p_office_note: d.officeNote || null,
  });
  if (result.ok) after(() => Promise.allSettled([notifyComplaintDecided(d.id, auth.profile.id), ...(approval ? [notifyOpsTasks(d.id)] : [])]));
  return result;
}

export async function closeComplaint(input: { id: string; message?: string }): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  const p = z.object({ id, message }).safeParse(input);
  if (!p.success) return { ok: false, error: p.error.issues[0].message };
  return call('office_close_complaint', { p_id: p.data.id, p_message: p.data.message || null });
}
