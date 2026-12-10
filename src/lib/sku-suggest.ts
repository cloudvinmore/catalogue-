// Suggested codes for the product forms, in the shape the catalogue already uses (WL-DC-101-WAL). A suggestion only fills an
// empty box or replaces an earlier suggestion: whatever someone types stays. Client-safe, pure.

import type { Brand } from '@/lib/types';

const BRAND_CODE: Record<Brand, string> = { WESTLA: 'WL', WONDERWOOD: 'WW', GENERAL: 'GN' };

const words = (s: string) => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);

/** "Oslo dining chair" in VESLA / Dining Chair -> WL-DC-OSLO. Empty until the name has a letter or digit. */
export function suggestProductSku(brand: Brand, category: string | undefined, name: string): string {
  const all = words(name);
  if (!all.length) return '';
  const cat = words(category ?? '');
  const own = all.filter((w) => !cat.includes(w));
  const slug = (own.length ? own : all).join('').slice(0, 12);
  const initials = cat.map((w) => w[0]).join('').slice(0, 3);
  return [BRAND_CODE[brand], initials, slug].filter(Boolean).join('-');
}

export function suggestColourSku(productSku: string, colourName: string): string {
  const sku = productSku.trim().toUpperCase();
  const colour = words(colourName).join('').slice(0, 8);
  return sku && colour ? `${sku}-${colour}` : '';
}
