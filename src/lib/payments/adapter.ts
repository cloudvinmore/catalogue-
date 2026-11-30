import 'server-only';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/*
 * Razorpay Payment Links adapter + signed-webhook helpers.
 *   PAYMENT_MOCK_MODE=true   no network: links are fake (gateway MOCK) and "Simulate payment" posts a correctly SIGNED
 *                            payment_link.paid event to the real /api/webhooks/razorpay route, so the whole path is exercised.
 *   PAYMENT_MOCK_MODE=false  Razorpay API (RAZORPAY_KEY_ID / RAZORPAY_KEY_SECRET) + RAZORPAY_WEBHOOK_SECRET.
 * Mock mode is an explicit opt-in: anything other than the exact string "true" means real payments.
 * NOTE: the Razorpay request/response fields below follow their public Payment Links and webhook docs and must be
 * confirmed against live test-mode credentials before go-live; everything provider-specific lives in this file.
 */

export const isPaymentMockMode = () => process.env.PAYMENT_MOCK_MODE === 'true';

export class PaymentProviderError extends Error {}

/** The webhook signing secret. In mock mode a stable dev secret is derived so the local flow works without setup. */
export function webhookSecret(): string | null {
  const configured = process.env.RAZORPAY_WEBHOOK_SECRET?.trim();
  if (configured) return configured;
  if (isPaymentMockMode()) return createHash('sha256').update(`indfurn-mock-webhook:${process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'dev'}`).digest('hex');
  return null;
}

/** Razorpay signs the RAW body with HMAC-SHA256 (hex). Constant-time compare; any length mismatch fails. */
export function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest('hex');
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signature.trim().toLowerCase(), 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export type CreatedLink = { gateway: 'RAZORPAY' | 'MOCK'; gatewayLinkId: string; shortUrl: string };

export async function createPaymentLink(input: {
  amount: number;
  expiresAt: Date;
  referenceId: string;
  description: string;
  customer: { name: string; contact: string };
}): Promise<CreatedLink> {
  if (isPaymentMockMode()) {
    const id = `plink_mock_${randomBytes(6).toString('hex')}`;
    return { gateway: 'MOCK', gatewayLinkId: id, shortUrl: `https://rzp.io/i/${id.slice(-10)}` };
  }
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) throw new PaymentProviderError('Online payments are not set up yet. Record a cash or bank advance instead.');
  const res = await fetch('https://api.razorpay.com/v1/payment_links', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}` },
    body: JSON.stringify({
      amount: Math.round(input.amount * 100),
      currency: 'INR',
      accept_partial: false,
      expire_by: Math.floor(input.expiresAt.getTime() / 1000),
      reference_id: input.referenceId,
      description: input.description,
      customer: { name: input.customer.name, contact: `+91${input.customer.contact.replace(/\D/g, '').slice(-10)}` },
      notify: { sms: false, email: false },
      reminder_enable: false,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; short_url?: string };
  if (!res.ok || !body.id || !body.short_url) throw new PaymentProviderError('The payment provider did not create the link. Try again in a moment.');
  return { gateway: 'RAZORPAY', gatewayLinkId: body.id, shortUrl: body.short_url };
}

/** Best effort: stop an unpaid link from being payable once it is replaced. */
export async function cancelRemoteLink(gatewayLinkId: string): Promise<void> {
  if (isPaymentMockMode() || gatewayLinkId.startsWith('plink_mock_')) return;
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) return;
  await fetch(`https://api.razorpay.com/v1/payment_links/${encodeURIComponent(gatewayLinkId)}/cancel`, {
    method: 'POST',
    headers: { Authorization: `Basic ${Buffer.from(`${keyId}:${keySecret}`).toString('base64')}` },
    signal: AbortSignal.timeout(10_000),
  }).catch(() => undefined);
}

export type ParsedEvent = {
  event: string;
  linkId: string | null;
  amountPaise: number | null;
  paymentId: string | null;
  method: string | null;
  utr: string | null;
};

/** Pull the few fields we use out of a Razorpay webhook body (payment_link.paid / .expired / .cancelled). */
export function parseWebhookEvent(body: unknown): ParsedEvent | null {
  if (!body || typeof body !== 'object') return null;
  const b = body as { event?: unknown; payload?: Record<string, { entity?: Record<string, unknown> } | undefined> };
  if (typeof b.event !== 'string') return null;
  const link = b.payload?.payment_link?.entity;
  const pay = b.payload?.payment?.entity;
  const acq = (pay?.acquirer_data ?? {}) as Record<string, unknown>;
  const pick = (v: unknown) => (typeof v === 'string' && v ? v : null);
  const amountPaid = typeof link?.amount_paid === 'number' && link.amount_paid > 0 ? link.amount_paid : null;
  const payAmount = typeof pay?.amount === 'number' ? pay.amount : null;
  return {
    event: b.event,
    linkId: pick(link?.id),
    amountPaise: amountPaid ?? payAmount,
    paymentId: pick(pay?.id),
    method: pick(pay?.method),
    utr: pick(acq.rrn) ?? pick(acq.upi_transaction_id) ?? pick(acq.bank_transaction_id) ?? pick(pay?.id),
  };
}

/** A Razorpay-shaped payment_link.paid event, signed with the webhook secret (mock mode only). */
export function buildSignedPaidEvent(link: { gatewayLinkId: string; amount: number; orderId: string }, secret: string) {
  const paymentId = `pay_mock_${randomBytes(7).toString('hex')}`;
  const paise = Math.round(link.amount * 100);
  const body = JSON.stringify({
    entity: 'event',
    event: 'payment_link.paid',
    created_at: Math.floor(Date.now() / 1000),
    payload: {
      payment_link: { entity: { id: link.gatewayLinkId, reference_id: link.orderId, amount: paise, amount_paid: paise, status: 'paid' } },
      payment: { entity: { id: paymentId, amount: paise, currency: 'INR', method: 'upi', status: 'captured', acquirer_data: { rrn: `MOCK${Math.floor(1e11 + Math.random() * 9e11)}` } } },
    },
  });
  return { body, signature: createHmac('sha256', secret).update(body).digest('hex'), eventId: `evt_mock_${paymentId.slice(-10)}` };
}
