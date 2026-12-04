import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';
import { getQrBaseUrl } from './base-url';
import type { Sticker, StickerLayout } from './stickers';

/**
 * The ONLY fields a product sticker may carry: brand, name, colour, SKU and the `/p/<SKU>` link.
 * Built field by field (never spread from an order line or product row), so a price, total or customer detail can never ride along.
 */
export type ProductLabel = {
  sku: string;
  name: string;
  brand: Brand | null;
  subBrand?: string | null;
  color?: string | null;
  piecesPerSet?: number | null;
};

/** Formats offered outside the QR studio (orders, claims). */
export const QUICK_LABEL_FORMATS = [
  { value: 'A4_24', label: 'A4 grid', hint: '24 per sheet' },
  { value: 'T50x25', label: 'Thermal 50×25', hint: 'mm roll' },
  { value: 'T50x50', label: 'Thermal 50×50', hint: 'mm roll' },
] as const satisfies readonly { value: StickerLayout; label: string; hint: string }[];

export const MAX_LABELS_PER_ITEM = 100;
export const clampLabelCount = (n: number) => Math.min(MAX_LABELS_PER_ITEM, Math.max(1, Math.round(Number.isFinite(n) ? n : 1)));

export function productQrLink(sku: string) {
  return `${getQrBaseUrl()}/p/${encodeURIComponent(sku.toUpperCase())}`;
}

export function productLabelSticker(label: ProductLabel, extra: { setLabel?: boolean; extraLine?: string } = {}): Sticker {
  const brandLine = label.brand ? `${formatBrandLabel(label.brand)}${label.subBrand ? ` · ${label.subBrand}` : ''}` : 'INDFURN';
  const pieces = label.piecesPerSet ?? 1;
  return {
    qr: productQrLink(label.sku),
    title: label.sku.toUpperCase(),
    lines: [
      brandLine,
      label.name,
      label.color ? `Colour: ${label.color}` : '',
      extra.setLabel !== false && pieces > 1 ? `Set of ${pieces} pcs` : '',
      extra.extraLine?.trim() ?? '',
    ],
  };
}
