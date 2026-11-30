import { NextResponse } from 'next/server';
import { failure, guardSalesRoute, json } from '@/lib/api-utils';
import { buildSignedPaidEvent, isPaymentMockMode, webhookSecret } from '@/lib/payments/adapter';
import { createClient } from '@/lib/supabase/server';
import { mockPaySchema } from '@/lib/validation/order';

/**
 * PAYMENT_MOCK_MODE only: "Simulate payment paid". Builds a Razorpay-shaped payment_link.paid event, signs it with the
 * webhook secret and POSTs it to the REAL /api/webhooks/razorpay route, so signature check, idempotency and the
 * atomic advance update all run exactly as they will in production. 404 whenever mock mode is off.
 */
export async function POST(req: Request) {
  if (!isPaymentMockMode()) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  const g = await guardSalesRoute(req, { bucket: 'pay-mock', limit: 30 });
  if (!g.ok) return g.res;
  const parsed = mockPaySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: 'Unknown payment link.' }, 400);
  const secret = webhookSecret();
  if (!secret) return json({ ok: false, error: 'No webhook secret is configured.' }, 503);

  try {
    const supabase = await createClient();
    const { data: link } = await supabase
      .from('payment_links')
      .select('id, order_id, gateway, gateway_link_id, amount, status, expires_at')
      .eq('id', parsed.data.link_id)
      .maybeSingle();
    if (!link || link.gateway !== 'MOCK') return json({ ok: false, error: 'Unknown payment link.' }, 404);
    if (link.status !== 'ACTIVE' || new Date(link.expires_at as string).getTime() <= Date.now()) {
      return json({ ok: false, error: 'This link has expired. Create a new one.' }, 409);
    }
    const evt = buildSignedPaidEvent({ gatewayLinkId: link.gateway_link_id as string, amount: Number(link.amount), orderId: link.order_id as string }, secret);
    const res = await fetch(`${new URL(req.url).origin}/api/webhooks/razorpay`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-razorpay-signature': evt.signature, 'x-razorpay-event-id': evt.eventId },
      body: evt.body,
      signal: AbortSignal.timeout(15_000),
    });
    const out = (await res.json().catch(() => ({}))) as Record<string, unknown>;
    return json({ ok: res.ok && out.ok !== false, ...out }, res.ok ? 200 : 502);
  } catch (e) {
    return failure(e);
  }
}
