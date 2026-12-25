'use server';

import { z } from 'zod';
import { authorizeDealer } from '@/lib/auth/session';
import { dealerLineDetails, dealerLinePhotos, dealerOutOfStockBreakdown, dealerPackQtys, dealerUnavailableLines, type DealerLineDetail } from '@/lib/dealer/catalogue';
import { MAX_ENQUIRY_LINES, MAX_ENQUIRY_QTY } from '@/lib/dealer/enquiry-storage';
import { SHARE_MAX_PHOTOS } from '@/lib/dealer/share-files';
import { authorizeDealerViewer } from '@/lib/dealer/viewer';
import { rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';

const Items = z
  .array(
    z.object({
      productId: z.string().uuid(),
      variantId: z.string().uuid().nullable(),
      qty: z.number().int().min(1).max(MAX_ENQUIRY_QTY),
    }),
  )
  .min(1, 'Add a product to your cart first.')
  .max(MAX_ENQUIRY_LINES, `A cart holds up to ${MAX_ENQUIRY_LINES} products.`);

export type EnquirySent = {
  /** The logged enquiry's id. */
  id: string;
  target: 'SALESPERSON' | 'DEALER_OWNER';
  name: string | null;
  phone: string;
  items: { name: string; sku: string; colour: string | null; qty: number; packQty?: number; outOfStock?: true }[];
};

/** Said when a cart still holds a product or colour no longer in this login's catalogue (same wording whether filtered or discontinued). */
const UNAVAILABLE_IN_CART = 'Some products in your cart are no longer available. Remove them to send your enquiry.';

/** Said when a cart line went out of stock after it was added. */
const OUT_OF_STOCK_IN_CART = 'Some products in your cart are out of stock. Remove them to send your enquiry.';

/** Said when a Promotions cart line hit 0 stock before enquiry send (never leaks internal counts). */
const PROMO_SOLD_OUT_IN_CART = 'Sold out — remove this item to send your enquiry.';

/**
 * Logs the enquiry (the database checks every line against this firm's own catalogue and picks the recipient), then hands
 * back the number and the validated lines for the WhatsApp text. A client sends ids and quantities only.
 */
export async function sendDealerEnquiry(input: z.input<typeof Items>): Promise<ActionResult<EnquirySent>> {
  const auth = await authorizeDealer();
  if (!auth.ok) return auth;
  const parsed = Items.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  if (!rateLimit(`dealer-enquiry:${auth.profile.id}`, 20, 60_000).ok) return { ok: false, error: 'Too many attempts. Please wait a minute.' };

  // Verify catalogue scope/availability against the dealer views on this login's session (fail closed).
  // Unavailable and out-of-stock lines (product or colour) are refused: viewing is open, enquiring is not.
  let outOfStock = new Set<number>();
  try {
    const [unavailable, oos] = await Promise.all([
      dealerUnavailableLines(parsed.data.map((l) => ({ productId: l.productId, variantId: l.variantId }))),
      dealerOutOfStockBreakdown(parsed.data.map((l) => ({ productId: l.productId, variantId: l.variantId }))),
    ]);
    if (unavailable.size > 0) return { ok: false, error: UNAVAILABLE_IN_CART };
    if (oos.promoSoldOut.size > 0) return { ok: false, error: PROMO_SOLD_OUT_IN_CART };
    if (oos.all.size > 0) return { ok: false, error: OUT_OF_STOCK_IN_CART };
    outOfStock = oos.all;
  } catch (e) {
    console.error('[dealer enquiry] availability check', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to send. Check your connection and try again.' };
  }

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('log_dealer_enquiry', {
    p_items: parsed.data.map((l) => ({ product_id: l.productId, variant_id: l.variantId, qty: l.qty })),
  });
  if (error) {
    if (error.message.trim() === 'PROMO_SOLD_OUT') return { ok: false, error: PROMO_SOLD_OUT_IN_CART };
    return { ok: false, error: dbMessage(error, 'Unable to send. Check your connection and try again.', 'dealer enquiry') };
  }
  const r = data as {
    id: string;
    target: EnquirySent['target'];
    name: string | null;
    phone: string;
    items: { product_id: string; variant_id?: string | null; name: string; sku: string; colour: string | null; qty: number }[];
  };
  const packs = await dealerPackQtys([...new Set(r.items.map((i) => i.product_id))]);
  const oosKeys = new Set([...outOfStock].map((idx) => `${parsed.data[idx].productId}:${parsed.data[idx].variantId ?? ''}`));
  const items: EnquirySent['items'] = r.items.map((i, idx) => {
    const req = parsed.data[idx];
    const matched = req && req.productId === i.product_id && (req.variantId ?? null) === (i.variant_id ?? null);
    const isOos = matched ? outOfStock.has(idx) : oosKeys.has(`${i.product_id}:${i.variant_id ?? ''}`);
    return { name: i.name, sku: i.sku, colour: i.colour, qty: i.qty, ...(packs.has(i.product_id) ? { packQty: packs.get(i.product_id) } : {}), ...(isOos ? { outOfStock: true as const } : {}) };
  });
  return { ok: true, data: { id: r.id, target: r.target, name: r.name, phone: r.phone, items } };
}

const PhotoLines = z
  .array(z.object({ productId: z.string().uuid(), variantId: z.string().uuid().nullable() }))
  .min(1)
  .max(SHARE_MAX_PHOTOS);

/** Signed photo links for "Share with photos". Price-free: ids in, links out, in the same order. */
export async function dealerEnquiryPhotos(input: z.input<typeof PhotoLines>): Promise<ActionResult<{ urls: (string | null)[] }>> {
  const auth = await authorizeDealerViewer();
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = PhotoLines.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Unable to load these products. Please try again.' };
  if (!rateLimit(`dealer-photos:${auth.profileId}`, 60, 60_000).ok) return { ok: false, error: 'Too many requests. Please wait a minute.' };
  return { ok: true, data: { urls: await dealerLinePhotos(parsed.data) } };
}

const CartLines = z
  .array(z.object({ productId: z.string().uuid(), variantId: z.string().uuid().nullable() }))
  .min(1)
  .max(MAX_ENQUIRY_LINES);

/** Brand, finish dot, photo and availability flags for the cart's rows. Price-free: ids in, nothing but what a row shows comes back. */
export async function dealerCartDetails(input: z.input<typeof CartLines>): Promise<ActionResult<{ lines: DealerLineDetail[] }>> {
  const auth = await authorizeDealerViewer();
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = CartLines.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'Unable to load these products. Please try again.' };
  if (!rateLimit(`dealer-cart:${auth.profileId}`, 60, 60_000).ok) return { ok: false, error: 'Too many requests. Please wait a minute.' };
  return { ok: true, data: { lines: await dealerLineDetails(parsed.data) } };
}
