// The WhatsApp message for a dealer enquiry. Price-free by construction: built from product, colour, SKU and quantity only.
// Each item carries its `/p/<SKU>` link, which opens only for a signed-in person: nothing is public.
import { productQrUrl } from '@/lib/qr/payload';

export type EnquiryTextItem = { name: string; sku: string; colour: string | null; qty: number; outOfStock?: true };

export function buildEnquiryText(input: {
  firm: string;
  senderName: string;
  senderCode: string;
  recipientName: string | null;
  /** DEALER_OWNER: a team member asking their own firm's owner. */
  target: 'SALESPERSON' | 'DEALER_OWNER';
  items: EnquiryTextItem[];
}): string {
  const first = input.recipientName?.trim().split(/\s+/)[0];
  const lines = input.items.map((it, i) => `${i + 1}. ${it.name}${it.colour ? ` · ${it.colour}` : ''} · ${it.sku} · Qty ${it.qty}${it.outOfStock ? ' (out of stock)' : ''} · ${productQrUrl(it.sku)}`);
  const ask = input.target === 'SALESPERSON' ? 'Please confirm availability and the next steps.' : 'Please review and place this with INDFURN.';
  return [
    `${first ? `Hello ${first},` : 'Hello,'} this is ${input.senderName} from ${input.firm} (${input.senderCode}).`,
    '',
    `Enquiry for ${input.items.length} ${input.items.length === 1 ? 'item' : 'items'}:`,
    ...lines,
    '',
    ask,
  ].join('\n');
}
