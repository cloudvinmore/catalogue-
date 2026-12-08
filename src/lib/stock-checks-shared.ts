// "Ask Warehouse" stock pings (migration 026). Client-safe. Nothing here is, or may become, a price.
import { z } from 'zod';

export const STOCK_STATUSES = ['PENDING', 'AVAILABLE', 'PARTIAL', 'OUT_OF_STOCK'] as const;
export type StockStatus = (typeof STOCK_STATUSES)[number];
export type StockAnswer = Exclude<StockStatus, 'PENDING'>;

export type StockCheck = {
  id: string;
  productId: string;
  variantId: string | null;
  productName: string;
  colorName: string | null;
  sku: string;
  requestedQty: number;
  /** Business or customer name only. */
  customerLabel: string | null;
  salesNote: string | null;
  status: StockStatus;
  availableQty: number | null;
  warehouseNote: string | null;
  createdAt: string;
  respondedAt: string | null;
  requestedByName: string | null;
  requestedByCode: string | null;
  respondedByName: string | null;
  /** The signed-in person sent it. */
  mine: boolean;
  imageUrl: string | null;
};

export const NOTE_MAX = 300;

/** What the Warehouse answered, in words. */
export function stockAnswerText(c: Pick<StockCheck, 'status' | 'availableQty'>): string {
  if (c.status === 'AVAILABLE') return 'In Stock ✓';
  if (c.status === 'PARTIAL') return `Partial: ${c.availableQty ?? 0} pcs available`;
  if (c.status === 'OUT_OF_STOCK') return 'Out of Stock';
  return 'Waiting on Warehouse…';
}

/** Same rules as app.has_contact_text / app.has_price_text, so the mistake shows before sending. Null = fine. */
export function noteProblem(text: string): string | null {
  if (text.length > NOTE_MAX) return `Keep the note under ${NOTE_MAX} characters.`;
  if (/[0-9]{2}[a-z]{5}[0-9]{4}[a-z][0-9a-z]z[0-9a-z]/i.test(text) || /([0-9][ .()-]?){9}[0-9]/.test(text)) {
    return 'Leave phone numbers and GSTINs out of the note.';
  }
  if (/(₹|\brs\.? *[0-9]|\binr\b|\brupees?\b|[0-9] *\/-|\b(mrp|dp|price|discount)\b)/i.test(text)) {
    return 'Leave prices out of the note. Warehouse never sees them.';
  }
  return null;
}

const note = z
  .string()
  .trim()
  .superRefine((v, ctx) => {
    const problem = noteProblem(v);
    if (problem) ctx.addIssue({ code: 'custom', message: problem });
  });

export const requestStockSchema = z.object({
  productId: z.string().uuid(),
  variantId: z.string().uuid().nullable(),
  qty: z.number().int().min(1).max(9999),
  note,
});

export const respondStockSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['AVAILABLE', 'PARTIAL', 'OUT_OF_STOCK']),
  availableQty: z.number().int().min(1).max(9999).nullable(),
  note,
});

const clock = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

/** "just now", "4 min ago", "3 h ago", then the date and time. */
export function timeAgo(iso: string, now = Date.now()): string {
  const mins = Math.floor((now - new Date(iso).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 24 * 60) return `${Math.floor(mins / 60)} h ago`;
  return clock.format(new Date(iso));
}
