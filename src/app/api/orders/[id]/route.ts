import { failure, guardSalesRoute, json, UUID_RE } from '@/lib/api-utils';
import { runOrderOp } from '@/lib/orders';
import { orderOpSchema } from '@/lib/validation/order';
import { createClient } from '@/lib/supabase/server';

/**
 * Status probe for the payment panel: has the bank confirmed yet? Statuses and timestamps only, never an amount.
 * Read through the caller's session, so RLS applies.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guardSalesRoute(req, { bucket: 'order-status', limit: 60, needsJson: false, permissions: ['create_orders', 'verify_stock', 'verify_payments'] });
  if (!g.ok) return g.res;
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'Order not found.' }, 400);
  const supabase = await createClient();
  const [{ data: order }, { data: link }] = await Promise.all([
    supabase.from('orders_quotes').select('status, updated_at').eq('id', id).maybeSingle(),
    supabase.from('payment_links').select('status, expires_at').eq('order_id', id).order('created_at', { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (!order) return json({ ok: false, error: 'Order not found.' }, 404);
  return json({ ok: true, status: order.status, linkStatus: link?.status ?? null, linkExpiresAt: link?.expires_at ?? null, version: order.updated_at });
}

/** One operation per call: edit lines, GST split, notes, quotation, stock check, lock, revision, cancel, offline advance. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guardSalesRoute(req, { bucket: 'order-op', limit: 120, permissions: ['create_orders', 'verify_stock', 'verify_payments'] });
  if (!g.ok) return g.res;
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'Order not found.' }, 404);
  const parsed = orderOpSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: 'That request was not valid. Check the numbers and try again.' }, 400);
  try {
    return json({ ok: true, ...(await runOrderOp(id, parsed.data)) });
  } catch (e) {
    return failure(e);
  }
}
