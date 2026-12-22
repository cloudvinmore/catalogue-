// The WhatsApp message for a dealer enquiry. Price-free by construction: built from product, colour, SKU and quantity only.
// Where a quantity leaves loose pieces, the carton split is added: pieces only, never a charge.
// Each item carries its `/p/<SKU>` link, which opens only for a signed-in person: nothing is public.
import { cartonLabel } from '@/lib/carton';
import { productQrUrl } from '@/lib/qr/payload';

export type EnquiryTextItem = { name: string; sku: string; colour: string | null; qty: number; packQty?: number | null; outOfStock?: true };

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
  const lines = input.items.map((it, i) => {
    const split = cartonLabel(it.qty, it.packQty);
    return `${i + 1}. ${it.name}${it.colour ? ` · ${it.colour}` : ''} · ${it.sku} · Qty ${it.qty}${split ? ` (${split})` : ''}${it.outOfStock ? ' (Out of stock)' : ''} · ${productQrUrl(it.sku)}`;
  });
  const ask = input.target === 'SALESPERSON' ? 'Please confirm availability and advise on the next steps.' : 'Please review and forward this enquiry to INDFURN.';
  return [
    first ? `Dear ${first},` : 'Hello,',
    `This is ${input.senderName} from ${input.firm} (${input.senderCode}).`,
    '',
    `Enquiry for ${input.items.length} ${input.items.length === 1 ? 'product' : 'products'}:`,
    ...lines,
    '',
    ask,
  ].join('\n');
}
