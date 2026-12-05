// Shared (client + server) types and WhatsApp helpers for 100% price-free Lookbook PDF sharing.
// NEVER add currency, prices, discounts, tax rates, or payment fields here.

import type { Brand } from '@/lib/types';

export const LOOKBOOK_MAX_PRODUCTS = 12;

export type LookbookSwatch = {
  name: string;
  hex: string | null;
};

export type LookbookProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  description: string | null;
  pieces_per_set: number;
  heroUrl: string | null;
  swatches: LookbookSwatch[];
  specs: Record<string, string>;
};

export type LookbookCustomerPrefill = {
  id: string;
  displayName: string;
  whatsapp: string | null;
};

/**
 * Builds a polite price-free WhatsApp message referencing the INDFURN Lookbook PDF.
 * Uses customer's 10-digit WhatsApp when provided, or opens WhatsApp's recipient picker otherwise.
 */
export function whatsappLookbookHref(opts: {
  phone?: string | null;
  customerName?: string | null;
  count: number;
  note?: string | null;
}): string {
  const first = opts.customerName?.trim().split(/\s+/)[0];
  const greeting = first ? `Hello ${first},` : 'Hello,';
  const pieces = `${opts.count} ${opts.count === 1 ? 'curated furniture design' : 'curated furniture designs'}`;
  const noteLine = opts.note?.trim() ? `\n\nNote: ${opts.note.trim()}` : '';
  const body =
    `${greeting} sharing the INDFURN Product Lookbook PDF (${pieces}) with finishes and specifications for your review.${noteLine}\n\n` +
    'Please let us know which pieces you would like us to quote formally.';

  const digits = (opts.phone ?? '').replace(/\D/g, '').slice(-10);
  const encoded = encodeURIComponent(body);
  return /^[6-9][0-9]{9}$/.test(digits) ? `https://wa.me/91${digits}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
