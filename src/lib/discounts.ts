import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { parseDiscountCaps, type DiscountApproval, type DiscountApprovalRow, type DiscountApprovalStatus, type DiscountCaps } from '@/lib/discounts-shared';
import { OrderError } from '@/lib/orders';
import type { OrderStatus } from '@/lib/orders-shared';

/*
 * Discount approvals (migration 025). Every caller runs requirePermission / authorize first; the database decides again:
 * the approval columns can only change inside request_discount_approval / review_discount_approval, and the lock trigger
 * refuses a PI above the caller's limit. Nothing here is reachable for warehouse, production, Graphics or Security.
 */

type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export async function getDiscountCaps(): Promise<DiscountCaps> {
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'discount_caps').maybeSingle();
  return parseDiscountCaps(data?.value);
}

/**
 * The approval columns of one order, read on their own so the order page still opens on a database that does not have
 * migration 025 yet. Null = not available (nothing is shown and the database decides at lock time).
 */
export async function loadDiscountApproval(orderId: string): Promise<DiscountApproval | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('orders_quotes')
    .select('discount_approval_status, discount_max_pct_snapshot, discount_approval_note, discount_approved_by')
    .eq('id', orderId)
    .maybeSingle();
  if (error || !data) return null;
  const row = data as Row;
  const reviewer = row.discount_approved_by
    ? (await supabase.from('profiles').select('full_name').eq('id', row.discount_approved_by).maybeSingle()).data
    : null;
  return {
    status: row.discount_approval_status as DiscountApprovalStatus,
    coversPct: row.discount_max_pct_snapshot == null ? null : Number(row.discount_max_pct_snapshot),
    note: (row.discount_approval_note as string | null) ?? null,
    reviewedBy: (reviewer as Row | null)?.full_name ?? null,
  };
}

/** The two functions raise sentences written for staff; anything else stays generic. */
function rpcFail(error: { code?: string; message: string }): OrderError {
  if (error.code === 'P0001') return new OrderError(error.message, 409);
  if (error.code === 'P0002') return new OrderError('Order not found.', 404);
  if (error.code === '42501') return new OrderError(`${error.message.replace(/\.$/, '')}.`, 403);
  return new OrderError('Could not save that. Try again.', 500);
}

export async function requestDiscountApproval(orderId: string, note: string | null): Promise<{ needsOwner: boolean }> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('request_discount_approval', { p_order_id: orderId, p_note: note });
  if (error) throw rpcFail(error);
  return { needsOwner: Boolean((data as Row | null)?.needs_owner) };
}

export async function reviewDiscountApproval(orderId: string, decision: 'APPROVED' | 'REJECTED', note: string | null, seenPct: number | null): Promise<void> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('review_discount_approval', { p_order_id: orderId, p_decision: decision, p_note: note, p_seen_pct: seenPct });
  if (error) throw rpcFail(error);
}

/** The requests this reviewer can decide. Null = they could not be read (never shown as "nothing waiting"). */
export async function listDiscountApprovals(): Promise<DiscountApprovalRow[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_discount_approvals');
  if (error) {
    console.error('[discounts] list_discount_approvals', error.code, error.message);
    return null;
  }
  return ((data ?? []) as Row[]).map((r) => ({
    orderId: r.order_id as string,
    docNumber: (r.doc_number as string | null) ?? null,
    status: r.status as OrderStatus,
    customerName: (r.customer_name as string | null) ?? 'Customer',
    businessName: (r.business_name as string | null) ?? null,
    segment: r.segment as string,
    salesperson: (r.salesperson_name as string | null) ?? null,
    requestedAt: (r.requested_at as string | null) ?? null,
    note: (r.note as string | null) ?? null,
    pct: Number(r.discount_pct ?? 0),
    amountOff: Number(r.discount_amount ?? 0),
    total: Number(r.grand_total ?? 0),
    itemCount: Number(r.item_count ?? 0),
  }));
}
