'use client';

import { sendDealerEnquiry } from '@/app/(dealer-app)/dealer/enquiry/actions';
import { buildEnquiryText } from '@/lib/dealer/enquiry-text';
import type { EnquiryLine } from '@/lib/dealer/enquiry-storage';
import { whatsappLink } from '@/lib/money';

export type EnquirySender = { firm: string; name: string; code: string };

/** Logs the enquiry and builds the WhatsApp text from the lines the database accepted. */
export async function logEnquiry(lines: EnquiryLine[], sender: EnquirySender): Promise<{ ok: true; text: string; phone: string } | { ok: false; error: string }> {
  const res = await sendDealerEnquiry(lines.map((l) => ({ productId: l.productId, variantId: l.variantId, qty: l.qty })));
  if (!res.ok) return res;
  const { data } = res;
  const text = buildEnquiryText({ firm: sender.firm, senderName: sender.name, senderCode: sender.code, recipientName: data.name, target: data.target, items: data.items });
  return { ok: true, text, phone: data.phone };
}

/** Logs the enquiry, then opens WhatsApp with the text. Returns an error message, or null when WhatsApp was opened. */
export async function logAndOpenWhatsApp(lines: EnquiryLine[], sender: EnquirySender): Promise<string | null> {
  const sent = await logEnquiry(lines, sender);
  if (!sent.ok) return sent.error;
  const url = whatsappLink(sent.phone, sent.text);
  if (!window.open(url, '_blank', 'noopener')) window.location.assign(url); // a blocked pop-up still reaches WhatsApp
  return null;
}
