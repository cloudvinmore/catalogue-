'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { canAccess, canReviewDiscounts } from '@/lib/auth/permissions';
import { requestDiscountApproval, reviewDiscountApproval } from '@/lib/discounts';
import { getViewer } from '@/lib/catalogue';
import { activateVisit } from '@/lib/customer-session';
import { isMrpOnlySegment, type HealthStatus, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { addItemToDraft, findOpenDraft, OrderError, repriceDraftOrder, sendOrderToWarehouse, verifyOrderPayment } from '@/lib/orders';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const uuid = z.string().uuid();

/**
 * "Repeat" on the phone-order card: copy an earlier document's products, colours and quantities into the customer's open
 * draft (a fresh one when none is open), at TODAY's prices for their segment. Retail and architect customers stay MRP-only:
 * every line goes through addItemToDraft, which picks the tier from the stored segment (never from the client), and the
 * database tier triggers check it again. Discounts are not copied (they were agreed for that deal). Starts a PHONE visit
 * for the customer, so the draft opens straight after.
 */
export async function repeatOrderToDraft(orderId: string): Promise<ActionResult<{ redirect: string; added: number; skipped: number }>> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  if (!canAccess(auth.profile, 'manage_customers')) return { ok: false, error: 'Your account cannot start customer visits.' };
  if (!uuid.safeParse(orderId).success) return { ok: false, error: 'Unknown order.' };

  const supabase = await createClient();
  // RLS: only order handlers read orders; the customer must be visible to this person too.
  const { data: source } = await supabase.from('orders_quotes').select('id, customer_id').eq('id', orderId).maybeSingle();
  if (!source) return { ok: false, error: 'Order not found.' };
  const [{ data: customer }, { data: items }] = await Promise.all([
    supabase.from('customers').select('id, full_name, business_name, segment, gst_health_status, default_brand_view').eq('id', source.customer_id).maybeSingle(),
    supabase.from('order_items').select('product_id, variant_id, requested_qty').eq('order_id', orderId).order('created_at', { ascending: true }),
  ]);
  if (!customer) return { ok: false, error: 'Customer not found.' };
  const lines = ((items ?? []) as { product_id: string | null; variant_id: string | null; requested_qty: number }[]).filter((l) => l.product_id && l.variant_id);
  if (!lines.length) return { ok: false, error: 'That order has no products that can be repeated.' };

  const segment = customer.segment as Segment;
  const brand: SessionBrand = isMrpOnlySegment(segment) ? 'BOTH' : ((customer.default_brand_view as SessionBrand | null) ?? 'BOTH');
  const { data: visitId, error } = await supabase.rpc('start_customer_visit', { p_customer: customer.id, p_brand: brand, p_channel: 'PHONE' });
  if (error || !visitId) return { ok: false, error: 'Could not start the visit. Try again.' };
  await activateVisit(customer.id, visitId as string, brand);

  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: 'Your session has ended. Sign in again.' };
  // The visit cookie was set in this request, so name the customer explicitly (segment re-read above through RLS).
  const asCustomer = {
    ...viewer,
    customer: {
      customerId: customer.id as string,
      visitId: visitId as string,
      full_name: customer.full_name as string,
      business_name: (customer.business_name as string | null) ?? null,
      segment,
      gst_health_status: customer.gst_health_status as HealthStatus,
    },
  };

  let draftId = (await findOpenDraft(supabase, customer.id))?.id ?? null;
  let added = 0;
  let skipped = 0;
  for (const l of lines) {
    try {
      const r = await addItemToDraft(asCustomer, { product_id: l.product_id!, variant_id: l.variant_id!, qty: l.requested_qty, discount_type: null, discount_value: 0 });
      draftId = r.orderId;
      added++;
    } catch (e) {
      if (e instanceof OrderError && e.status < 500) skipped++; // discontinued product or colour, no price yet, no DP rights
      else throw e;
    }
  }
  revalidatePath('/', 'layout');
  if (!draftId || !added) return { ok: false, error: 'None of those products can be ordered today.' };
  return { ok: true, data: { redirect: `/orders/${draftId}`, added, skipped } };
}

/** The order, the queue and the badges all show an approval: refresh them together. */
function revalidateApproval(orderId: string) {
  revalidatePath('/pending');
  revalidatePath(`/orders/${orderId}`);
  revalidatePath('/');
  revalidatePath('/', 'layout');
  revalidatePath('/admin', 'layout');
}

const requestSchema = z.object({ orderId: uuid, note: z.string().trim().max(500, 'Keep the reason under 500 characters.').optional() });

/** Ask for approval of a discount above the caller's limit. The database measures the discount and checks the caller. */
export async function requestDiscountApprovalAction(input: unknown): Promise<ActionResult<{ needsOwner: boolean }>> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  const parsed = requestSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Unknown order.' };
  try {
    const res = await requestDiscountApproval(parsed.data.orderId, parsed.data.note || null);
    revalidateApproval(parsed.data.orderId);
    return { ok: true, data: res };
  } catch (e) {
    return { ok: false, error: e instanceof OrderError ? e.message : 'Could not send the request. Try again.' };
  }
}

const reviewSchema = z.object({
  orderId: uuid,
  decision: z.enum(['APPROVED', 'REJECTED']),
  note: z.string().trim().max(500, 'Keep the note under 500 characters.').optional(),
  /** The discount the reviewer was looking at: an approval never covers more. */
  seenPct: z.number().min(0).max(100),
});

/** Approve or reject. Owner, or the requester's manager within the manager limit: the database enforces both. */
export async function reviewDiscountApprovalAction(input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  if (!canReviewDiscounts(auth.profile)) return { ok: false, error: 'You cannot review discounts.' };
  const parsed = reviewSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Unknown request.' };
  const { orderId, decision, note, seenPct } = parsed.data;
  try {
    await reviewDiscountApproval(orderId, decision, note || null, seenPct);
    revalidateApproval(orderId);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof OrderError ? e.message : 'Could not save your decision. Try again.' };
  }
}

/**
 * "Update to Latest Prices" on a draft or quotation. Only the order id comes from the client: the server reads today's
 * catalogue, recomputes the lines and totals, and never touches a locked PI. `orderId` in the answer is the document that
 * now holds the new prices (a quotation gets a revision).
 */
export async function repriceDraftOrderAction(orderId: unknown): Promise<ActionResult<{ orderId: string; updated: number; unavailable: number }>> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  const parsed = uuid.safeParse(orderId);
  if (!parsed.success) return { ok: false, error: 'Unknown order.' };
  try {
    const res = await repriceDraftOrder(parsed.data, canAccess(auth.profile, 'view_dp'));
    revalidatePath(`/orders/${parsed.data}`);
    revalidatePath(`/orders/${res.orderId}`);
    revalidatePath('/orders');
    revalidatePath('/', 'layout'); // a discount request can change with the prices
    return { ok: true, data: res };
  } catch (e) {
    revalidatePath(`/orders/${parsed.data}`);
    return { ok: false, error: e instanceof OrderError ? e.message : 'Could not update the prices. Try again.' };
  }
}

const verifySchema = z.object({
  paymentId: z.string().uuid(),
  status: z.enum(['VERIFIED', 'REJECTED']),
  note: z.string().trim().max(500).optional(),
});

const sendSchema = z.object({ orderId: z.string().uuid(), note: z.string().trim().max(500).optional() });

/** Optional shortcut for the owner and managers: send a locked PI to the warehouse before Accounts has verified a payment. */
export async function sendToWarehouseAction(
  input: unknown,
): Promise<ActionResult<{ orderId: string; passNumber: string; status: string }>> {
  const auth = await authorizePermission(['create_orders', 'verify_payments']);
  if (auth.ok && auth.profile.role !== 'super_admin' && auth.profile.role !== 'manager') return { ok: false, error: 'Only the owner or a manager can send a PI to the warehouse.' };
  if (!auth.ok) return auth;
  const parsed = sendSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'That request was not valid.' };
  try {
    const res = await sendOrderToWarehouse(parsed.data.orderId, parsed.data.note);
    revalidatePath('/orders');
    revalidatePath(`/orders/${res.order_id}`);
    revalidatePath('/despatch');
    return { ok: true, data: { orderId: res.order_id, passNumber: res.pass_number, status: res.status } };
  } catch (e) {
    return { ok: false, error: e instanceof OrderError ? e.message : 'Could not send this PI to the warehouse.' };
  }
}

export async function verifyPaymentAction(
  input: unknown,
): Promise<ActionResult<{ paymentId: string; orderId: string; verifiedStatus: 'VERIFIED' | 'REJECTED'; despatchPassId: string | null }>> {
  const auth = await authorizePermission('verify_payments');
  if (!auth.ok) return auth;
  const parsed = verifySchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid verification request.' };

  try {
    const res = await verifyOrderPayment(parsed.data.paymentId, parsed.data.status, parsed.data.note);
    revalidatePath('/orders');
    revalidatePath(`/orders/${res.order_id}`);
    revalidatePath('/despatch');
    revalidatePath('/');
    return {
      ok: true,
      data: {
        paymentId: res.payment_id,
        orderId: res.order_id,
        verifiedStatus: parsed.data.status,
        despatchPassId: res.despatch_pass_id,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof OrderError ? e.message : 'Could not update payment verification.' };
  }
}
