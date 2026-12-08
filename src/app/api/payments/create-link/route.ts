import { failure, guardSalesRoute, json } from '@/lib/api-utils';
import { OrderError, assertAdvanceFits, loadOrderRowForPayments } from '@/lib/orders';
import { cancelRemoteLink, createPaymentLink, PaymentProviderError } from '@/lib/payments/adapter';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { resolveExpiry } from '@/lib/payments/expiry';
import { createLinkSchema } from '@/lib/validation/order';

/**
 * Create an expirable payment link for an advance on a locked PI. The amount is the advance the customer pays now;
 * the prompt-payment discount is applied when the (signed) webhook confirms it. Sales/admin only.
 */
export async function POST(req: Request) {
  const g = await guardSalesRoute(req, { bucket: 'pay-link', limit: 20 });
  if (!g.ok) return g.res;
  const parsed = createLinkSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: 'Enter an amount and an expiry between 15 minutes and 30 days.' }, 400);
  const { order_id, amount, expiry_minutes, expires_on_date } = parsed.data;
  const expiry = resolveExpiry({ expiryMinutes: expiry_minutes, expiresOnDate: expires_on_date });
  if (!expiry.ok) return json({ ok: false, error: expiry.error }, 400);

  try {
    const supabase = await createClient();
    const order = await loadOrderRowForPayments(supabase, order_id);
    if (order.status !== 'PI_LOCKED' && order.status !== 'ADVANCE_PAID') throw new OrderError('Payment links are for a locked PI.', 409);
    assertAdvanceFits(order, amount);

    const { data: customer } = await supabase
      .from('orders_quotes')
      .select('doc_number, customer:customers(full_name, mobile_number)')
      .eq('id', order_id)
      .maybeSingle();
    const c = (customer as unknown as { doc_number: string | null; customer: { full_name: string; mobile_number: string } } | null)?.customer;
    if (!c) throw new OrderError('Order not found.', 404);

    const admin = createAdminClient();
    // One payable link at a time: replace any unpaid one.
    const { data: old } = await admin.from('payment_links').select('id, gateway_link_id').eq('order_id', order_id).eq('status', 'ACTIVE');
    for (const o of old ?? []) {
      await cancelRemoteLink(o.gateway_link_id as string);
      await admin.from('payment_links').update({ status: 'CANCELLED' }).eq('id', o.id);
    }

    const expiresAt = expiry.at;
    const created = await createPaymentLink({
      amount,
      expiresAt,
      referenceId: order_id,
      description: `Advance for ${(customer as { doc_number: string | null }).doc_number ?? 'order'}`,
      customer: { name: c.full_name, contact: c.mobile_number },
    });
    const { data: row, error } = await admin
      .from('payment_links')
      .insert({
        order_id,
        gateway: created.gateway,
        gateway_link_id: created.gatewayLinkId,
        short_url: created.shortUrl,
        amount,
        advance_discount_rate: order.advance_discount_rate,
        status: 'ACTIVE',
        expires_at: expiresAt.toISOString(),
      })
      .select('id')
      .single();
    if (error || !row) throw new OrderError('Could not save the payment link.', 500);
    return json({ ok: true, linkId: row.id, shortUrl: created.shortUrl, expiresAt: expiresAt.toISOString() });
  } catch (e) {
    if (e instanceof PaymentProviderError) return json({ ok: false, error: e.message }, 502);
    return failure(e);
  }
}
