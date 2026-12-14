'use client';

import { sendDealerEnquiry } from '@/app/(dealer-app)/dealer/enquiry/actions';
import { buildEnquiryText } from '@/lib/dealer/enquiry-text';
import type { EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { whatsappLink } from '@/lib/money';

export type EnquirySender = { firm: string; name: string; code: string };

export type LoggedEnquiry = { id: string; recipientName: string | null; text: string; phone: string };
type Logged = ({ ok: true } & LoggedEnquiry) | { ok: false; error: string };

/** Logs the enquiry and builds the WhatsApp text from the lines the database accepted. */
export async function logEnquiry(lines: EnquiryLine[], sender: EnquirySender): Promise<Logged> {
  const res = await sendDealerEnquiry(lines.map((l) => ({ productId: l.productId, variantId: l.variantId, qty: l.qty }))).catch(() => null);
  if (!res) return { ok: false, error: 'Could not send that. Check your connection and try again.' };
  if (!res.ok) return res;
  const { data } = res;
  const text = buildEnquiryText({ firm: sender.firm, senderName: sender.name, senderCode: sender.code, recipientName: data.name, target: data.target, items: data.items });
  return { ok: true, id: data.id, recipientName: data.name, text, phone: data.phone };
}

/** Logs the enquiry, then opens WhatsApp with the text. Nothing is opened when logging fails. */
export async function logAndOpenWhatsApp(lines: EnquiryLine[], sender: EnquirySender): Promise<Logged> {
  const sent = await logEnquiry(lines, sender);
  if (!sent.ok) return sent;
  const url = whatsappLink(sent.phone, sent.text);
  // No 'noopener' feature: with it window.open always returns null, and the app page would go to WhatsApp as well.
  const opened = window.open(url, '_blank');
  if (opened) opened.opener = null;
  else window.location.assign(url); // a blocked pop-up still reaches WhatsApp
  return sent;
}
