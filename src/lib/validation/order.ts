import { z } from 'zod';

const discountType = z.enum(['PERCENT', 'FIXED']).nullable().optional();
const money = z.number().finite().min(0).max(100_000_000);
const qty = z.number().int().min(1).max(9999);

/** Add or update one line in the active customer's open draft. Prices are NEVER accepted from the client: unknown keys are dropped. */
export const addItemSchema = z.object({
  product_id: z.string().uuid(),
  variant_id: z.string().uuid(),
  qty,
  discount_type: discountType,
  discount_value: money.default(0),
});
export type AddItemInput = z.input<typeof addItemSchema>;

/** One PATCH endpoint, one operation per call. */
export const orderOpSchema = z.discriminatedUnion('op', [
  z.object({ op: z.literal('update_item'), item_id: z.string().uuid(), qty, discount_type: discountType, discount_value: money.default(0) }),
  z.object({ op: z.literal('remove_item'), item_id: z.string().uuid() }),
  z.object({ op: z.literal('set_gst'), gst_type: z.enum(['INTRA_STATE', 'INTER_STATE']) }),
  z.object({ op: z.literal('set_notes'), notes: z.string().trim().max(1000) }),
  z.object({ op: z.literal('quote') }),
  z.object({ op: z.literal('request_stock') }),
  z.object({ op: z.literal('reopen') }),
  z.object({
    op: z.literal('confirm_stock'),
    items: z.array(z.object({ id: z.string().uuid(), verified_qty: z.number().int().min(0).max(9999) })).min(1).max(200),
    notes: z.string().trim().max(1000).optional(),
  }),
  z.object({ op: z.literal('lock') }),
  z.object({ op: z.literal('revise') }),
  z.object({ op: z.literal('cancel') }),
  z.object({ op: z.literal('mark_delivered') }),
  z.object({
    op: z.literal('record_advance'),
    amount: z.number().finite().gt(0).max(100_000_000),
    mode: z.enum(['CASH', 'BANK_TRANSFER']),
    reference: z.string().trim().max(200).optional(),
  }),
]);
export type OrderOp = z.infer<typeof orderOpSchema>;

export const createLinkSchema = z.object({
  order_id: z.string().uuid(),
  amount: z.number().finite().gt(0).max(100_000_000),
  expiry_minutes: z.number().int().min(15).max(43_200).default(2880),
  expires_on_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export const mockPaySchema = z.object({ link_id: z.string().uuid() });
