import { NextResponse } from 'next/server';
import { parseWebhookEvent, verifyWebhookSignature, webhookSecret } from '@/lib/payments/adapter';
import { createAdminClient } from '@/lib/supabase/admin';

/*
 * Razorpay webhook. PUBLIC route (no session): trust comes only from the HMAC-SHA256 signature of the raw body.
 *   - signature wrong or missing  -> 400, nothing read or written
 *   - payment_link.paid           -> public.apply_advance (service role), idempotent on the payment id: a replayed event never credits twice
 *   - payment_link.expired/.cancelled -> mark the link
 * Always answers 200 once the signature is valid (even for events we ignore) so Razorpay does not retry forever.
 */
const noStore = { 'Cache-Control': 'no-store' };
const reply = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: noStore });

export async function POST(req: Request) {
  const secret = webhookSecret();
  if (!secret) return reply({ ok: false, error: 'Webhook is not configured.' }, 503);

  const raw = await req.text();
  if (raw.length > 200_000) return reply({ ok: false, error: 'Payload too large.' }, 413);
  if (!verifyWebhookSignature(raw, req.headers.get('x-razorpay-signature'), secret)) return reply({ ok: false, error: 'Invalid signature.' }, 400);

  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return reply({ ok: false, error: 'Invalid payload.' }, 400);
  }
  const evt = parseWebhookEvent(body);
  if (!evt || !evt.linkId) return reply({ ok: true, ignored: 'no payment link in this event' });

  const admin = createAdminClient();
  const { data: link } = await admin.from('payment_links').select('id, order_id, amount, status, gateway_link_id').eq('gateway_link_id', evt.linkId).maybeSingle();
  if (!link) return reply({ ok: true, ignored: 'unknown payment link' });

  if (evt.event === 'payment_link.expired' || evt.event === 'payment_link.cancelled') {
    await admin.from('payment_links').update({ status: evt.event === 'payment_link.expired' ? 'EXPIRED' : 'CANCELLED' }).eq('id', link.id).eq('status', 'ACTIVE');
    return reply({ ok: true });
  }
  if (evt.event !== 'payment_link.paid') return reply({ ok: true, ignored: evt.event });

  // The money received must be exactly what the link asked for.
  if (evt.amountPaise !== Math.round(Number(link.amount) * 100)) {
    await admin.from('payment_links').update({ raw_webhook: { mismatch: true, received_paise: evt.amountPaise, event: body } }).eq('id', link.id);
    return reply({ ok: false, error: 'Amount does not match the link. Not credited; review it in Razorpay.' });
  }

  // Idempotency key: the Razorpay payment id (one credit per payment), falling back to the event id header.
  const eventKey = evt.paymentId ?? req.headers.get('x-razorpay-event-id');
  if (!eventKey) return reply({ ok: false, error: 'Event has no payment id.' }, 400);

  const { data, error } = await admin.rpc('apply_advance', {
    p_order: link.order_id,
    p_amount: Number(link.amount),
    p_mode: 'PAYMENT_LINK',
    p_reference: `Payment link ${link.gateway_link_id}`,
    p_utr: evt.utr,
    p_method: evt.method,
    p_link: link.id,
    p_event: `rzp:${eventKey}`,
    p_raw: body,
  });
  if (error) {
    // The customer has paid but the order could not take it (for example it was cancelled meanwhile). Keep the evidence, tell Razorpay we have it.
    await admin.from('payment_links').update({ status: 'PAID', paid_at: new Date().toISOString(), utr_number: evt.utr, payment_method: evt.method, raw_webhook: { needs_review: error.message, event: body } }).eq('id', link.id);
    return reply({ ok: false, needsReview: true, error: error.message });
  }
  const r = data as Record<string, unknown>;
  return reply({ ok: true, duplicate: Boolean(r.duplicate), status: r.status, advancePaid: r.advance_paid, advanceDiscount: r.advance_discount_amount, balance: r.balance_payable });
}
