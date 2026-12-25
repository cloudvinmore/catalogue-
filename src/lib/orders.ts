import 'server-only';
import { cache } from 'react';
import { canAccess, ownSalesScope } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { LOOSE_PIECE_RULE_CACHE_TAG, sharedSetting } from '@/lib/global-cache';
import type { Viewer } from '@/lib/catalogue';
import { isMrpOnlySegment, type Segment } from '@/lib/customer-shared';
import { getDiscountCaps } from '@/lib/discounts';
import { discountCapFor, formatPct } from '@/lib/discounts-shared';
import {
  defaultGstType,
  discountError,
  effectiveDiscountPct,
  isGstInclusiveTier,
  lineFigures,
  loosePiece,
  orderTotals,
  parseLoosePct,
  round2,
  type DiscountType,
  type GstType,
} from '@/lib/money';
import { townOf } from '@/lib/town';
import { sanitizeSearch, signImagePaths, signThumbPaths } from '@/lib/products';
import {
  effectiveQty,
  isLockedStatus,
  nextSteps,
  PRE_LOCK_STATUSES,
  QUOTE_VALIDITY_DAYS,
  quoteValidUntil,
  type PriceDrift,
  type DocType,
  type LineColour,
  type OrderLine,
  type OrderListRow,
  type OrderStatus,
  type OrderView,
} from '@/lib/orders-shared';
import type { AddItemInput, OrderOp } from '@/lib/validation/order';
import { addItemSchema } from '@/lib/validation/order';
import { isVariantOutOfStock } from '@/lib/specs';
import type { SessionProfile } from '@/lib/types';
import { dbMessage, NO_PERMISSION } from '@/lib/db-messages';

/*
 * Drafts and quotations for sales, managers and the owner ONLY (earlier PIs are read-only) (every caller runs authorize/requireRole first; RLS also limits these tables to sales/admin).
 * All prices are derived here, on the server, from the database. A client can send a product, a colour, a quantity and a
 * discount: never a price, tier, total or tax figure.
 */

export class OrderError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}

/** Said when a line references an inactive, unpublished, or deleted product/colour. */
export const UNAVAILABLE_QUOTE = 'This product or colour is no longer in the catalogue.';
export const OUT_OF_STOCK_QUOTE = 'This product or colour is out of stock and cannot be added to a quotation.';

type Sb = Awaited<ReturnType<typeof createClient>>;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (v: unknown) => Number(v ?? 0);

/** The signed-in salesperson's id when they see only their own orders (048); null for the owner and managers. */
const orderScope = async () => ownSalesScope(await getSessionProfile());

/** Postgres exceptions raised on purpose (P0001) carry a message meant for staff; anything else stays generic. */
function dbFail(error: { code?: string; message: string }, fallback = 'Unable to save changes. Check your connection and try again.'): OrderError {
  if (error.code === 'P0001') return new OrderError(dbMessage(error, fallback, 'orders'), 409);
  if (error.code === 'P0002') return new OrderError('Quotation not found.', 404);
  if (error.code === '42501') return new OrderError(NO_PERMISSION, 403);
  return new OrderError(fallback, 500);
}

/* ----------------------------------------------------------------------------- settings */

export type OrderSettings = {
  company: { name: string; gstin: string; address: string; state: string; stateCode: string; phone: string; email: string };
  bank: { accountName: string; bankName: string; accountNumber: string; ifsc: string; branch: string; upiId: string };
  disclaimer: string;
  piTerms: string;
};

export async function getOrderSettings(supabase?: Sb): Promise<OrderSettings> {
  const sb = supabase ?? (await createClient());
  const { data } = await sb.from('app_settings').select('key, value').in('key', ['company_profile', 'company_bank_details', 'quotation_disclaimer', 'pi_terms']);
  const s = Object.fromEntries((data ?? []).map((r: Row) => [r.key, r.value]));
  const c: Row = s.company_profile ?? {};
  const b: Row = s.company_bank_details ?? {};
  return {
    company: { name: c.name || 'INDFURN', gstin: c.gstin ?? '', address: c.address ?? '', state: c.state || 'Kerala', stateCode: c.state_code || '32', phone: c.phone ?? '', email: c.email ?? '' },
    bank: { accountName: b.account_name ?? '', bankName: b.bank_name ?? '', accountNumber: b.account_number ?? '', ifsc: b.ifsc ?? '', branch: b.branch ?? '', upiId: b.upi_id ?? '' },
    disclaimer: typeof s.quotation_disclaimer === 'string' && s.quotation_disclaimer ? s.quotation_disclaimer : 'Subject to stock availability at the time of order confirmation.',
    piTerms: typeof s.pi_terms === 'string' ? s.pi_terms : '',
  };
}

/** What a quotation PDF prints besides the order itself: when it was issued, and whom the customer can call. */
export type QuoteExtras = { issuedAt: string | null; contact: { name: string; phone: string } | null };

/**
 * The contact is the customer's assigned salesperson, else whoever made the quotation; only a sales person or manager who is
 * still active (never the owner). The order is read with the caller's session, so RLS decides who gets this far. The phone is
 * a private column (034) that is printed on purpose: the service role reads that one name and number.
 */
export async function loadQuoteExtras(orderId: string): Promise<QuoteExtras> {
  const supabase = await createClient();
  const { data } = await supabase.from('orders_quotes').select('quoted_at, created_by, customer:customers(assigned_salesman_id)').eq('id', orderId).maybeSingle();
  const row = data as unknown as { quoted_at: string | null; created_by: string | null; customer: { assigned_salesman_id: string | null } | null } | null;
  if (!row) return { issuedAt: null, contact: null };

  const ids = [row.customer?.assigned_salesman_id, row.created_by].filter((id): id is string => Boolean(id));
  let contact: QuoteExtras['contact'] = null;
  if (ids.length) {
    const { data: people, error } = await createAdminClient().from('profiles').select('id, full_name, phone, role, is_active').in('id', ids);
    if (error) console.error('[orders] quotation contact', error.message);
    const person = ids.map((id) => (people ?? []).find((p) => p.id === id)).find((p) => p?.is_active && (p.role === 'sales_staff' || p.role === 'manager'));
    if (person) contact = { name: person.full_name as string, phone: (person.phone as string | null) ?? '' };
  }
  return { issuedAt: row.quoted_at, contact };
}

/* ----------------------------------------------------------------------------- the open draft */

/** The customer's most recently updated open DRAFT, or null. */
export async function findOpenDraft(supabase: Sb, customerId: string): Promise<{ id: string; gstType: GstType; tier: Tier } | null> {
  const scope = await orderScope();
  let query = supabase.from('orders_quotes').select('id, gst_type, pricing_tier').eq('customer_id', customerId).eq('status', 'DRAFT');
  if (scope) query = query.eq('created_by', scope);
  const { data } = await query.order('updated_at', { ascending: false }).limit(1).maybeSingle();
  return data ? { id: data.id as string, gstType: data.gst_type as GstType, tier: data.pricing_tier as Tier } : null;
}

type DraftItem = { product_id: string | null; variant_id: string | null };

/**
 * The open draft with its lines in one query, shared by the layout's badge and the product page within one render.
 * Reads only: writes use findOpenDraft, which is never memoised.
 */
const readOpenDraft = cache(async (customerId: string): Promise<{ id: string; items: DraftItem[] } | null> => {
  const [supabase, scope] = await Promise.all([createClient(), orderScope()]);
  let query = supabase.from('orders_quotes').select('id, order_items(product_id, variant_id)').eq('customer_id', customerId).eq('status', 'DRAFT');
  if (scope) query = query.eq('created_by', scope);
  const { data } = await query.order('updated_at', { ascending: false }).limit(1).maybeSingle();
  return data ? { id: data.id as string, items: (data.order_items ?? []) as unknown as DraftItem[] } : null;
});

/** The attended customer's open draft and how many items it holds (the Quotations badge, the strip, New quotation). */
export async function openDraftSummary(customerId: string): Promise<{ id: string; itemCount: number } | null> {
  const draft = await readOpenDraft(customerId);
  return draft ? { id: draft.id, itemCount: draft.items.length } : null;
}

/** Which colours of this product are already in the open draft (ids only, no prices). */
export async function draftLinesFor(customerId: string, productId: string) {
  const draft = await readOpenDraft(customerId);
  const variantIds = (draft?.items ?? []).flatMap((r) => (r.product_id === productId && r.variant_id ? [r.variant_id] : []));
  return { draftId: draft?.id ?? null, variantIds };
}

/** The column is not there yet (code deployed before migration 058). */
const NO_COLUMN = new Set(['PGRST204', '42703']);

/**
 * Carton size and minimum order per product (057), from the price-free view. No row, or no view yet, means neither.
 */
async function cartonSizes(supabase: Sb, productIds: string[]): Promise<Map<string, { moq: number | null; pack: number | null }>> {
  if (!productIds.length) return new Map();
  const { data, error } = await supabase.from('product_extras_public').select('product_id, moq_qty, pack_qty').in('product_id', productIds);
  if (error && !['PGRST205', '42P01'].includes(error.code ?? '')) console.error('[orders] carton sizes', error.message);
  return new Map(((data ?? []) as Row[]).map((r) => [r.product_id as string, { moq: (r.moq_qty as number | null) ?? null, pack: (r.pack_qty as number | null) ?? null }]));
}

/**
 * Recompute and store a draft's totals (and each line's taxable value) from its stored lines. Drafts only: a sent
 * quotation or a PI keeps exactly what it was issued with.
 */
export async function recalcOrder(supabase: Sb, orderId: string): Promise<void> {
  const { data: order } = await supabase.from('orders_quotes').select('gst_type, status, pricing_tier').eq('id', orderId).maybeSingle();
  if (!order) throw new OrderError('Quotation not found.', 404);
  if (order.status !== 'DRAFT') return;
  // Any write re-runs the loose-piece trigger (058), so every draft line takes today's percentage and carton size.
  const { error: refreshError } = await supabase.from('order_items').update({ loose_surcharge: 0 }).eq('order_id', orderId);
  if (refreshError && !NO_COLUMN.has(refreshError.code ?? '')) throw dbFail(refreshError);
  // Explicit columns (falling back if 058 columns are absent).
  let itemsRes = await supabase.from('order_items').select('id, base_unit_price, requested_qty, net_unit_price, gst_rate, line_total, loose_surcharge').eq('order_id', orderId);
  if (itemsRes.error && NO_COLUMN.has(itemsRes.error.code ?? '')) {
    itemsRes = (await supabase.from('order_items').select('id, base_unit_price, requested_qty, net_unit_price, gst_rate, line_total').eq('order_id', orderId)) as typeof itemsRes;
  }
  const { data: items, error: itemsError } = itemsRes;
  if (itemsError) throw dbFail(itemsError);
  const inclusive = isGstInclusiveTier(order.pricing_tier as Tier);
  const lines = ((items ?? []) as Row[]).map((i) => ({
    id: i.id as string,
    stored: num(i.line_total),
    base: num(i.base_unit_price),
    qty: i.requested_qty as number,
    netUnit: num(i.net_unit_price),
    gstRate: num(i.gst_rate),
    looseSurcharge: num(i.loose_surcharge ?? 0),
  }));
  // A draft saved before MRP became GST-inclusive still holds the old taxable value on its lines.
  for (const l of lines) {
    // line_total is the goods value alone; the loose-piece charge stays in its own column
    const taxable = orderTotals([{ ...l, looseSurcharge: 0 }], order.gst_type as GstType, inclusive).taxable;
    if (Math.round(taxable * 100) === Math.round(l.stored * 100)) continue;
    const { error } = await supabase.from('order_items').update({ line_total: taxable }).eq('id', l.id);
    if (error) throw dbFail(error);
  }
  const totals = orderTotals(lines, order.gst_type as GstType, inclusive);
  const { error } = await supabase
    .from('orders_quotes')
    .update({ subtotal: totals.subtotal, item_discount_total: totals.itemDiscountTotal, gst_amount: totals.gstAmount, grand_total: totals.grandTotal, balance_payable: totals.grandTotal })
    .eq('id', orderId);
  if (error) throw dbFail(error);
}

/* ----------------------------------------------------------------------------- discount limit */

type Discount = { base: number; type: DiscountType | null; value: number };
const pctOf = (d: Discount) => effectiveDiscountPct(d.base, d.type, d.value);

/** This person's limit from `discount_caps`; null = no limit (the owner). */
async function discountLimit(profile: SessionProfile): Promise<number | null> {
  return discountCapFor(profile, await getDiscountCaps());
}

/**
 * Refuses a line discount above the writer's limit. A discount already on the line (set by someone with a higher limit)
 * may stay as it is or come down, so changing a quantity never strips what was agreed.
 */
function assertWithinCap(cap: number | null, next: Discount, previous?: Discount) {
  if (cap === null) return;
  const pct = pctOf(next);
  if (pct <= cap || (previous && pct <= pctOf(previous))) return;
  throw new OrderError(`Your discount limit is ${formatPct(cap)}. Contact your manager for a higher discount.`, 403);
}

/**
 * Checks draft/quote lines against the price-free views:
 * - `unavailable`: product or chosen colour is missing, inactive, unpublished, or gone (still blocked from quotes).
 * - `outOfStock`: active product/colour currently marked out of stock (refused on add, grow and quote; flagged on old lines).
 */
async function lineAvailabilityStates(
  supabase: Sb,
  lines: { id?: string; productId: string | null; variantId: string | null; requestedQty?: number; promoReservedQty?: number }[],
): Promise<{ unavailable: Set<number>; outOfStock: Set<number>; promoInfo: Map<number, { isPromo: boolean; promoStock: number }> }> {
  const unavailable = new Set<number>();
  const outOfStock = new Set<number>();
  const promoInfo = new Map<number, { isPromo: boolean; promoStock: number }>();
  const productIds = [...new Set(lines.map((l) => l.productId).filter((p): p is string => Boolean(p)))];
  const variantIds = [...new Set(lines.map((l) => l.variantId).filter((v): v is string => Boolean(v)))];
  const byId = new Map<string, { isActive: boolean; isPromo: boolean; availability: string | null; out_of_stock_variants: unknown }>();
  const activeVariants = new Set<string>();
  const variantStock = new Map<string, number>();
  const productChunks: string[][] = [];
  for (let i = 0; i < productIds.length; i += 100) productChunks.push(productIds.slice(i, i + 100));
  const variantChunks: string[][] = [];
  for (let i = 0; i < variantIds.length; i += 100) variantChunks.push(variantIds.slice(i, i + 100));
  const [prodResults, varResults] = await Promise.all([
    Promise.all(
      productChunks.map(async (chunk) => {
        const res = await supabase
          .from('products_public')
          .select('id, is_active, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants')
          .in('id', chunk);
        if (res.error && NO_COLUMN.has(res.error.code ?? '')) {
          return supabase
            .from('products_public')
            .select('id, is_active, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants')
            .in('id', chunk);
        }
        return res;
      }),
    ),
    Promise.all(
      variantChunks.map(async (chunk) => {
        const res = await supabase.from('product_variants_public').select('id, product_id, promo_stock').in('id', chunk);
        if (res.error && NO_COLUMN.has(res.error.code ?? '')) {
          return supabase.from('product_variants_public').select('id, product_id').in('id', chunk);
        }
        return res;
      }),
    ),
  ]);
  for (const res of prodResults) {
    if (res.error) throw dbFail(res.error);
    for (const r of (res.data ?? []) as Row[]) {
      byId.set(r.id as string, {
        isActive: r.is_active === true,
        isPromo: r.is_promo === true,
        availability: (r.availability as string | null) ?? null,
        out_of_stock_variants: r.out_of_stock_variants,
      });
    }
  }
  for (const res of varResults) {
    if (res.error) throw dbFail(res.error);
    for (const r of (res.data ?? []) as Row[]) {
      activeVariants.add(`${r.product_id as string}:${r.id as string}`);
      if (typeof r.promo_stock === 'number') variantStock.set(r.id as string, Math.max(0, r.promo_stock));
    }
  }
  lines.forEach((l, i) => {
    if (!l.productId) {
      unavailable.add(i);
      return;
    }
    const prod = byId.get(l.productId);
    if (!prod || !prod.isActive || (l.variantId !== null && !activeVariants.has(`${l.productId}:${l.variantId}`))) {
      unavailable.add(i);
      return;
    }
    if (prod.isPromo) {
      const remaining = l.variantId ? (variantStock.get(l.variantId) ?? 0) : 0;
      promoInfo.set(i, { isPromo: true, promoStock: remaining });
      // Already-reserved pieces stay valid even when remaining shelf stock drops to 0.
      const needed = Math.max(0, (l.requestedQty ?? 1) - (l.promoReservedQty ?? 0));
      if (needed > remaining) outOfStock.add(i);
      return;
    }
    if (isVariantOutOfStock(prod, l.variantId)) outOfStock.add(i);
  });
  return { unavailable, outOfStock, promoInfo };
}

/** How many lines of each draft hold it back (no longer offered, or out of stock). One read for all of them; none on a failed read. */
async function blockedLineCounts(
  supabase: Sb,
  orders: { id: string; lines: { productId: string | null; variantId: string | null; requestedQty?: number; promoReservedQty?: number }[] }[],
): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  const all = orders.flatMap((o) =>
    o.lines.map((l) => ({
      order: o.id,
      productId: l.productId,
      variantId: l.variantId,
      requestedQty: l.requestedQty,
      promoReservedQty: l.promoReservedQty,
    })),
  );
  if (!all.length) return out;
  const states = await lineAvailabilityStates(supabase, all).catch(() => null);
  if (states) for (const i of [...states.unavailable, ...states.outOfStock]) out.set(all[i].order, (out.get(all[i].order) ?? 0) + 1);
  return out;
}

/** The same count for the drafts on a customer's page. */
export async function countBlockedLines(
  orders: { id: string; items: { product_id: string | null; variant_id: string | null; requested_qty?: number; promo_reserved_qty?: number }[] }[],
): Promise<Map<string, number>> {
  return blockedLineCounts(
    await createClient(),
    orders.map((o) => ({
      id: o.id,
      lines: o.items.map((i) => ({
        productId: i.product_id,
        variantId: i.variant_id,
        requestedQty: i.requested_qty,
        promoReservedQty: i.promo_reserved_qty,
      })),
    })),
  );
}

/** The colours of these products that can be ordered today, price-free, for a line whose own colour cannot. */
async function orderableColours(supabase: Sb, productIds: string[]): Promise<Map<string, LineColour[]>> {
  const out = new Map<string, LineColour[]>();
  if (!productIds.length) return out;
  const [prodRes, varRes] = await Promise.all([
    (async () => {
      const r = await supabase
        .from('products_public')
        .select('id, is_active, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants')
        .in('id', productIds);
      return r.error && NO_COLUMN.has(r.error.code ?? '')
        ? supabase.from('products_public').select('id, is_active, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants').in('id', productIds)
        : r;
    })(),
    (async () => {
      const r = await supabase
        .from('product_variants_public')
        .select('id, product_id, color_name, color_hex, variant_sku, promo_stock')
        .in('product_id', productIds)
        .order('variant_sku');
      return r.error && NO_COLUMN.has(r.error.code ?? '')
        ? supabase.from('product_variants_public').select('id, product_id, color_name, color_hex, variant_sku').in('product_id', productIds).order('variant_sku')
        : r;
    })(),
  ]);
  const byId = new Map(((prodRes.data ?? []) as Row[]).filter((p) => p.is_active === true).map((p) => [p.id as string, p]));
  for (const v of (varRes.data ?? []) as Row[]) {
    const p = byId.get(v.product_id);
    if (!p) continue;
    if (p.is_promo === true) {
      if (Math.max(0, Number(v.promo_stock ?? 0)) <= 0) continue;
    } else if (isVariantOutOfStock({ availability: p.availability ?? null, out_of_stock_variants: p.out_of_stock_variants }, v.id)) {
      continue;
    }
    out.set(v.product_id, [...(out.get(v.product_id) ?? []), { id: v.id, name: v.color_name ?? v.variant_sku, hex: v.color_hex ?? null }]);
  }
  return out;
}

const storedDiscount = (r: Row): Discount => ({ base: num(r.base_unit_price), type: (r.discount_type as DiscountType | null) ?? null, value: num(r.discount_value) });

/* ----------------------------------------------------------------------------- add / edit lines */

export async function addItemToDraft(viewer: Viewer, raw: AddItemInput): Promise<{ orderId: string; itemCount: number; updated: boolean }> {
  const input = addItemSchema.parse(raw);
  const customer = viewer.customer;
  if (!customer) throw new OrderError('Attend a customer to add products to a quotation.', 409);
  const supabase = await createClient();

  // Tier comes from the customer's segment, never from the client: retail and architects are MRP-only (dp_price is never selected for them).
  const tier: 'DP' | 'MRP' = isMrpOnlySegment(customer.segment) ? 'MRP' : 'DP';
  if (!canAccess(viewer.profile, 'create_orders')) throw new OrderError('Your account cannot create quotations.', 403);
  if (tier === 'DP' && !canAccess(viewer.profile, 'view_dp')) throw new OrderError('Dealer price is not available for your account. Contact your manager.', 403);
  // DP orders read the base table (needs view_dp); MRP orders read products_mrp, which has no dp_price column at all.
  const readProduct = async () => {
    const q =
      tier === 'DP'
        ? supabase.from('products').select('id, sku_code, name, gst_rate, is_active, is_promo, mrp_price, dp_price, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants')
        : supabase.from('products_mrp').select('id, sku_code, name, gst_rate, is_active, is_promo, mrp_price, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants');
    const r = await q.eq('id', input.product_id).eq('is_active', true).maybeSingle();
    if (r.error && NO_COLUMN.has(r.error.code ?? '')) {
      const fb =
        tier === 'DP'
          ? supabase.from('products').select('id, sku_code, name, gst_rate, is_active, mrp_price, dp_price, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants')
          : supabase.from('products_mrp').select('id, sku_code, name, gst_rate, is_active, mrp_price, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants');
      return fb.eq('id', input.product_id).eq('is_active', true).maybeSingle();
    }
    return r;
  };
  const readVariant = async () => {
    const r = await supabase
      .from('product_variants')
      .select('id, variant_sku, color_name, images, price_delta, is_active, promo_stock')
      .eq('id', input.variant_id)
      .eq('product_id', input.product_id)
      .eq('is_active', true)
      .maybeSingle();
    if (r.error && NO_COLUMN.has(r.error.code ?? '')) {
      return supabase
        .from('product_variants')
        .select('id, variant_sku, color_name, images, price_delta, is_active')
        .eq('id', input.variant_id)
        .eq('product_id', input.product_id)
        .eq('is_active', true)
        .maybeSingle();
    }
    return r;
  };
  // The open draft only needs the customer, so it is looked up in the same round trip as the product and colour.
  const [{ data: product }, { data: variant }, found] = await Promise.all([readProduct(), readVariant(), findOpenDraft(supabase, customer.customerId)]);
  if (!product || !variant) throw new OrderError('That product or colour is not available.', 404);
  const p = product as unknown as Row;
  const v = variant as unknown as Row;
  const isPromo = p.is_promo === true;
  // Non-promo products check manual OOS specs; promo products are governed atomically by promo_stock in the DB trigger.
  if (!isPromo && isVariantOutOfStock({ availability: (p.availability as string | null) ?? null, out_of_stock_variants: p.out_of_stock_variants }, input.variant_id)) {
    throw new OrderError(OUT_OF_STOCK_QUOTE, 409);
  }

  const base = round2((tier === 'DP' ? num(p.dp_price) : num(p.mrp_price)) + num(v.price_delta));
  if (!(base >= 0)) throw new OrderError('This product has no price yet.', 409);
  const discountType = (input.discount_type ?? null) as DiscountType | null;
  const dErr = discountError(base, discountType, input.discount_value);
  if (dErr) throw new OrderError(dErr, 400);

  let draft = found;
  const { data: existing } = draft
    ? await supabase.from('order_items').select('id, requested_qty, base_unit_price, discount_type, discount_value').eq('order_id', draft.id).eq('variant_id', input.variant_id).maybeSingle()
    : { data: null };
  if (input.discount_value > 0) {
    assertWithinCap(await discountLimit(viewer.profile), { base, type: discountType, value: input.discount_value }, existing ? storedDiscount(existing) : undefined);
  }
  if (!draft) {
    const { data: cust } = await supabase.from('customers').select('gstin').eq('id', customer.customerId).maybeSingle();
    const gstType = defaultGstType(cust?.gstin as string | null);
    const { data: created, error } = await supabase
      .from('orders_quotes')
      .insert({ customer_id: customer.customerId, visit_id: customer.visitId, created_by: viewer.profile.id, pricing_tier: tier, gst_type: gstType })
      .select('id')
      .single();
    if (error || !created) throw dbFail(error ?? { message: 'insert failed' });
    draft = { id: created.id as string, gstType, tier };
  }

  // No quantity asked for: an existing line keeps its own. Promo clearance items start at 1 (never carton MOQ);
  // regular dealer-price lines start at MOQ, else one carton, else one piece; MRP starts at one.
  let qty = input.qty ?? (existing?.requested_qty as number | undefined);
  if (qty === undefined) {
    if (isPromo) {
      qty = 1;
    } else {
      const sizes = draft.tier === 'DP' ? (await cartonSizes(supabase, [input.product_id])).get(input.product_id) : undefined;
      qty = Math.min(9999, sizes?.moq || sizes?.pack || 1);
    }
  }
  const fig = lineFigures({ base, qty, discountType, discountValue: input.discount_value, gstRate: num(p.gst_rate), gstInclusive: isGstInclusiveTier(draft.tier) });
  const row = {
    order_id: draft.id,
    product_id: input.product_id,
    variant_id: input.variant_id,
    sku_snapshot: v.variant_sku as string,
    name_snapshot: p.name as string,
    color_snapshot: (v.color_name as string | null) ?? null,
    image_snapshot: ((v.images as string[] | null) ?? [])[0] ?? null,
    requested_qty: qty,
    base_unit_price: base,
    discount_type: input.discount_value > 0 ? discountType : null,
    discount_value: discountType ? input.discount_value : 0,
    net_unit_price: fig.netUnit,
    gst_rate: num(p.gst_rate),
    line_total: fig.lineTotal,
  };

  if (existing) {
    const { error } = await supabase.from('order_items').update(row).eq('id', existing.id);
    if (error) throw dbFail(error);
  } else {
    const { error } = await supabase.from('order_items').insert(row);
    if (error) throw dbFail(error);
  }
  // The line count does not depend on the totals, so it is read while they are recomputed.
  const [, { count }] = await Promise.all([
    recalcOrder(supabase, draft.id),
    supabase.from('order_items').select('id', { count: 'exact', head: true }).eq('order_id', draft.id),
  ]);
  return { orderId: draft.id, itemCount: count ?? 0, updated: Boolean(existing) };
}

/* ----------------------------------------------------------------------------- price drift: a saved rate vs today's */

type Tier = 'DP' | 'MRP';
type RateLine = { productId: string | null; variantId: string | null; base: number };
type Rates = { mrp: Map<string, number>; dp: Map<string, number>; delta: Map<string, number> };

/** Retail buyers and architects are priced at MRP whatever the document says. */
const tierFor = (segment: Segment, stored: Tier): Tier => (isMrpOnlySegment(segment) ? 'MRP' : stored);

/**
 * Today's catalogue prices for these lines (only what is on offer: inactive rows are left out). Dealer price is read only
 * when asked for. Null = a read failed, so nothing can be said either way.
 */
async function currentRates(supabase: Sb, lines: RateLine[], withDp: boolean): Promise<Rates | null> {
  const productIds = [...new Set(lines.flatMap((l) => (l.productId ? [l.productId] : [])))];
  const variantIds = [...new Set(lines.flatMap((l) => (l.variantId ? [l.variantId] : [])))];
  const rates: Rates = { mrp: new Map(), dp: new Map(), delta: new Map() };
  for (let i = 0; i < productIds.length; i += 100) {
    const ids = productIds.slice(i, i + 100);
    const [mrp, dp] = await Promise.all([
      supabase.from('products_mrp').select('id, mrp_price').eq('is_active', true).in('id', ids),
      withDp ? supabase.from('products').select('id, dp_price').eq('is_active', true).in('id', ids) : null,
    ]);
    if (mrp.error || dp?.error) return null;
    for (const r of (mrp.data ?? []) as Row[]) rates.mrp.set(r.id as string, num(r.mrp_price));
    for (const r of (dp?.data ?? []) as Row[]) rates.dp.set(r.id as string, num(r.dp_price));
  }
  for (let i = 0; i < variantIds.length; i += 100) {
    const { data, error } = await supabase.from('product_variants').select('id, price_delta').eq('is_active', true).in('id', variantIds.slice(i, i + 100));
    if (error) return null;
    for (const r of (data ?? []) as Row[]) rates.delta.set(r.id as string, num(r.price_delta));
  }
  return rates;
}

/** Today's rate for a line; null = that product or colour is no longer offered. */
function rateFor(line: RateLine, tier: Tier, rates: Rates): number | null {
  if (!line.productId || !line.variantId) return null;
  const price = (tier === 'DP' ? rates.dp : rates.mrp).get(line.productId);
  const delta = rates.delta.get(line.variantId);
  return price === undefined || delta === undefined ? null : round2(price + delta);
}

/** Compared in paise, so a one-paisa change is not lost to floating point. */
const hasDrifted = (line: RateLine, rate: number | null) => rate === null || Math.round(rate * 100) !== Math.round(line.base * 100);

/**
 * Lines of an order that is not locked yet whose saved rate is no longer today's. Locked PIs are never compared: they keep
 * the prices they were issued with. A dealer-price order is only compared for someone who may see dealer price.
 */
export async function loadPriceDrift(order: OrderView, canViewDp: boolean): Promise<PriceDrift[]> {
  if (!PRE_LOCK_STATUSES.includes(order.status)) return [];
  const tier = tierFor(order.customer.segment, order.pricingTier);
  if (tier === 'DP' && !canViewDp) return [];
  const rates = await currentRates(await createClient(), order.items, tier === 'DP');
  if (!rates) return [];
  return order.items.flatMap((l) => {
    const rate = rateFor(l, tier, rates);
    return hasDrifted(l, rate) ? [{ itemId: l.id, name: l.name, color: l.color, oldRate: l.base, newRate: rate }] : [];
  });
}

/**
 * "Update to latest prices": every figure is read and computed here, nothing comes from the client. A draft is repriced in
 * place; an order waiting on stock goes back to draft first; a sent quotation stays as sent and a revision is repriced.
 * Quantities and discounts are kept. Lines that are no longer offered keep their earlier rate.
 */
export async function repriceDraftOrder(profile: SessionProfile, orderId: string): Promise<{ orderId: string; updated: number; unavailable: number }> {
  const canViewDp = canAccess(profile, 'view_dp');
  const order = await loadOrder(orderId);
  if (!order) throw new OrderError('Quotation not found.', 404);
  if (!PRE_LOCK_STATUSES.includes(order.status)) throw new OrderError('Only a draft or quotation can take new prices. A locked PI keeps its own.', 409);
  const tier = tierFor(order.customer.segment, order.pricingTier);
  if (tier === 'DP' && !canViewDp) throw new OrderError('Dealer price is not available for your account. Contact your manager.', 403);
  const drift = await loadPriceDrift(order, canViewDp);
  if (!drift.some((d) => d.newRate !== null)) {
    throw new OrderError(drift.length ? 'Those items are no longer in the catalogue, so there is no new price for them.' : 'These prices are already up to date.', 409);
  }

  const supabase = await createClient();
  let target = orderId;
  if (order.status === 'QUOTATION_SENT') {
    const { data, error } = await supabase.rpc('create_order_revision', { p_order: orderId });
    if (error) throw dbFail(error);
    target = data as unknown as string;
  } else if (order.status !== 'DRAFT') {
    const { error } = await supabase.rpc('reopen_draft', { p_order: orderId });
    if (error) throw dbFail(error);
  }
  // A customer who has since become MRP-only: the document follows before its lines do.
  if (tier === 'MRP' && order.pricingTier !== 'MRP') {
    const { error } = await supabase.from('orders_quotes').update({ pricing_tier: 'MRP' }).eq('id', target);
    if (error) throw dbFail(error);
  }

  const { data: items, error: readError } = await supabase
    .from('order_items')
    .select('id, product_id, variant_id, requested_qty, base_unit_price, discount_type, discount_value, gst_rate')
    .eq('order_id', target);
  if (readError) throw dbFail(readError);
  const rows = ((items ?? []) as Row[]).map((i) => ({ row: i, productId: i.product_id as string | null, variantId: i.variant_id as string | null, base: num(i.base_unit_price) }));
  const rates = await currentRates(supabase, rows, tier === 'DP');
  if (!rates) throw new OrderError('Unable to read the latest prices. Please try again.', 500);

  const cap = await discountLimit(profile);
  const { unavailable: blocked } = await lineAvailabilityStates(supabase, rows.map((r) => ({ productId: r.productId, variantId: r.variantId })));
  let updated = 0;
  let unavailable = 0;
  for (let i = 0; i < rows.length; i++) {
    const line = rows[i];
    const rate = blocked.has(i) ? null : rateFor(line, tier, rates);
    if (rate === null) {
      unavailable++;
      continue;
    }
    if (!hasDrifted(line, rate)) continue;
    const type = (line.row.discount_type as DiscountType | null) ?? null;
    // a flat rupee discount can never be more than the new rate
    let value = type === 'FIXED' ? Math.min(num(line.row.discount_value), rate) : num(line.row.discount_value);
    // on a lower rate the same rupees are a bigger percentage: never past the old percentage or this person's limit
    if (type === 'FIXED' && cap !== null) {
      const most = Math.max(cap, pctOf(storedDiscount(line.row)));
      if (pctOf({ base: rate, type, value }) > most) value = round2((rate * most) / 100);
    }
    const fig = lineFigures({ base: rate, qty: line.row.requested_qty as number, discountType: type, discountValue: value, gstRate: num(line.row.gst_rate), gstInclusive: isGstInclusiveTier(tier) });
    const { error } = await supabase
      .from('order_items')
      .update({ base_unit_price: rate, discount_value: value, net_unit_price: fig.netUnit, line_total: fig.lineTotal })
      .eq('id', line.row.id as string);
    if (error) throw dbFail(error);
    updated++;
  }
  await recalcOrder(supabase, target);
  return { orderId: target, updated, unavailable };
}

/** Which of these drafts and quotations carry an old rate (the Orders list pill): three batched reads, no per-order query. */
async function findOutdatedOrders(supabase: Sb, orders: { id: string; tier: Tier; items: RateLine[] }[], canViewDp: boolean): Promise<Set<string>> {
  const comparable = orders.filter((o) => o.tier === 'MRP' || canViewDp);
  const rates = await currentRates(supabase, comparable.flatMap((o) => o.items), comparable.some((o) => o.tier === 'DP'));
  if (!rates) return new Set();
  return new Set(comparable.filter((o) => o.items.some((l) => hasDrifted(l, rateFor(l, o.tier, rates)))).map((o) => o.id));
}

/* ----------------------------------------------------------------------------- reading */

/** `thumbs`: the line photos are for a screen, not a PDF, so they may be the smaller copies. */
export async function loadOrder(id: string, { thumbs = false }: { thumbs?: boolean } = {}): Promise<OrderView | null> {
  const [supabase, scope] = await Promise.all([createClient(), orderScope()]);
  let query = supabase
    .from('orders_quotes')
    .select(
      `id, doc_type, doc_number, status, pricing_tier, gst_type, notes, created_at, updated_at, quoted_at, locked_at, revision_of_id,
       subtotal, item_discount_total, gst_amount, grand_total, advance_paid, advance_discount_rate, advance_discount_amount, balance_payable,
       customer:customers(id, full_name, business_name, mobile_number, whatsapp_number, gstin, billing_address, shipping_address, segment),
       maker:profiles!created_by(full_name)`,
    )
    .eq('id', id);
  // Someone else's order is the same answer as one that does not exist: the page and the PDF both say not found.
  if (scope) query = query.eq('created_by', scope);
  const { data: o } = await query.maybeSingle();
  if (!o) return null;
  const order = o as unknown as Row;
  const status = order.status as OrderStatus;

  const [itemsRes, revision] = await Promise.all([
    supabase
      .from('order_items')
      .select(
        'id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot, requested_qty, verified_qty, base_unit_price, discount_type, discount_value, net_unit_price, gst_rate, line_total, pack_qty, loose_pct, loose_surcharge, promo_reserved_qty',
      )
      .eq('order_id', id)
      .order('created_at'),
    order.revision_of_id ? supabase.from('orders_quotes').select('doc_number').eq('id', order.revision_of_id).maybeSingle() : Promise.resolve({ data: null }),
  ]);
  let items = itemsRes.data as Row[] | null;
  if (itemsRes.error && NO_COLUMN.has(itemsRes.error.code ?? '')) {
    const fb058 = await supabase
      .from('order_items')
      .select(
        'id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot, requested_qty, verified_qty, base_unit_price, discount_type, discount_value, net_unit_price, gst_rate, line_total, pack_qty, loose_pct, loose_surcharge',
      )
      .eq('order_id', id)
      .order('created_at');
    if (fb058.error && NO_COLUMN.has(fb058.error.code ?? '')) {
      const fallback = await supabase
        .from('order_items')
        .select(
          'id, product_id, variant_id, sku_snapshot, name_snapshot, color_snapshot, image_snapshot, requested_qty, verified_qty, base_unit_price, discount_type, discount_value, net_unit_price, gst_rate, line_total',
        )
        .eq('order_id', id)
        .order('created_at');
      items = fallback.data as Row[] | null;
    } else {
      items = fb058.data as Row[] | null;
    }
  }

  const itemRows = (items ?? []) as Row[];
  const missingVariantIds = [...new Set(itemRows.filter((i) => !i.image_snapshot && i.variant_id).map((i) => i.variant_id as string))];
  const missingProductIds = [...new Set(itemRows.filter((i) => !i.image_snapshot && !i.variant_id && i.product_id).map((i) => i.product_id as string))];
  const [{ data: vImgs }, { data: pImgs }] = await Promise.all([
    missingVariantIds.length ? supabase.from('product_variants_public').select('id, images').in('id', missingVariantIds) : Promise.resolve({ data: [] }),
    missingProductIds.length
      ? supabase.from('product_variants_public').select('product_id, images, is_hero').in('product_id', missingProductIds).order('is_hero', { ascending: false })
      : Promise.resolve({ data: [] }),
  ]);
  const variantImg = new Map<string, string>();
  for (const v of (vImgs ?? []) as { id: string; images: string[] | null }[]) {
    if (v.images?.[0]) variantImg.set(v.id, v.images[0]);
  }
  const productImg = new Map<string, string>();
  for (const v of (pImgs ?? []) as { product_id: string; images: string[] | null }[]) {
    if (v.images?.[0] && !productImg.has(v.product_id)) productImg.set(v.product_id, v.images[0]);
  }
  const linePaths = itemRows.map(
    (i) => (i.image_snapshot as string | null) || (i.variant_id ? variantImg.get(i.variant_id as string) : undefined) || (i.product_id ? productImg.get(i.product_id as string) : undefined) || null,
  );
  const urls = await (thumbs ? signThumbPaths : signImagePaths)(linePaths.filter((p): p is string => Boolean(p))).catch(() => ({} as Record<string, string>));
  // A draft on dealer price shows today's loose-piece rule, which the next write stores. An issued document shows what was
  // stored. Before 058 the column is absent and nothing is charged (the database would not count it).
  const liveCartons = status === 'DRAFT' && order.pricing_tier === 'DP' && itemRows.some((i) => 'loose_surcharge' in i);
  const [sizes, looseRuleValue] = liveCartons
    ? await Promise.all([
        cartonSizes(supabase, [...new Set(itemRows.flatMap((i) => (i.product_id ? [i.product_id as string] : [])))]),
        sharedSetting('loose_piece_rule', LOOSE_PIECE_RULE_CACHE_TAG, () => supabase.from('app_settings').select('value').eq('key', 'loose_piece_rule').maybeSingle()),
      ])
    : [null, null];
  const loosePctToday = parseLoosePct(looseRuleValue);
  const lines: OrderLine[] = itemRows.map((i, idx) => {
    const qty = effectiveQty(i.requested_qty, i.verified_qty ?? null, status);
    const imgPath = linePaths[idx];
    const packQty = sizes ? (sizes.get(i.product_id)?.pack ?? null) : ((i.pack_qty as number | null | undefined) ?? null);
    const loose = sizes
      ? loosePiece({ base: num(i.base_unit_price), qty: i.requested_qty, packQty, pct: loosePctToday })
      : { loosePct: num(i.loose_pct ?? 0), looseSurcharge: num(i.loose_surcharge ?? 0) };
    return {
      id: i.id,
      productId: i.product_id ?? null,
      variantId: i.variant_id ?? null,
      sku: i.sku_snapshot,
      name: i.name_snapshot,
      color: i.color_snapshot ?? null,
      imageUrl: imgPath ? (urls[imgPath] ?? null) : null,
      requestedQty: i.requested_qty,
      verifiedQty: i.verified_qty ?? null,
      qty,
      base: num(i.base_unit_price),
      discountType: (i.discount_type as DiscountType | null) ?? null,
      discountValue: num(i.discount_value),
      netUnit: num(i.net_unit_price),
      gstRate: num(i.gst_rate),
      lineTotal: num(i.line_total),
      packQty: packQty && packQty >= 2 ? packQty : null,
      loosePct: sizes ? loosePctToday : loose.loosePct,
      looseSurcharge: loose.looseSurcharge,
      ...(typeof i.promo_reserved_qty === 'number' && i.promo_reserved_qty > 0 ? { promoReservedQty: i.promo_reserved_qty } : {}),
    };
  });
  // Flag unavailable (removed/inactive) lines and out-of-stock advance-order lines separately.
  if (status === 'DRAFT' && lines.length) {
    const states = await lineAvailabilityStates(
      supabase,
      lines.map((l) => ({
        productId: l.productId,
        variantId: l.variantId,
        requestedQty: l.requestedQty,
        promoReservedQty: l.promoReservedQty ?? 0,
      })),
    ).catch(() => ({
      unavailable: new Set<number>(),
      outOfStock: new Set<number>(),
      promoInfo: new Map<number, { isPromo: boolean; promoStock: number }>(),
    }));
    lines.forEach((l, i) => {
      const pInfo = states.promoInfo.get(i);
      if (pInfo?.isPromo) {
        l.isPromo = true;
        l.promoRemainingStock = pInfo.promoStock;
      }
      if (states.unavailable.has(i)) l.unavailable = true;
      else if (states.outOfStock.has(i)) l.outOfStock = true;
    });
    // A line that cannot be quoted is offered the product's other colours, less those already on this draft.
    const stuck = lines.filter((l) => l.productId && (l.unavailable || l.outOfStock));
    const colours = await orderableColours(supabase, [...new Set(stuck.map((l) => l.productId as string))]);
    const taken = new Set(lines.map((l) => l.variantId));
    for (const l of stuck) l.otherColours = (colours.get(l.productId as string) ?? []).filter((c) => !taken.has(c.id));
  }

  const gstType = order.gst_type as GstType;
  const counted = lines.filter((l) => l.qty > 0);
  // A draft takes today's basis. An issued document keeps the one it was written with: MRP quotations sent before MRP
  // became GST-inclusive stored net x qty as the taxable value, newer ones store less than that. PIs are all older.
  const mrpTier = isGstInclusiveTier(order.pricing_tier as Tier);
  const gstInclusive =
    status === 'DRAFT'
      ? mrpTier
      : mrpTier &&
        (status === 'QUOTATION_SENT' || status === 'CANCELLED') &&
        lines.some((l) => Math.round(l.lineTotal * 100) < Math.round(l.netUnit * 100) * l.requestedQty);
  const computed = orderTotals(counted.map((l) => ({ base: l.base, qty: l.qty, netUnit: l.netUnit, gstRate: l.gstRate, looseSurcharge: l.looseSurcharge })), gstType, gstInclusive);
  // Issued documents show exactly what was stored when they were issued, never a recomputation.
  const issued = isLockedStatus(status) || status === 'QUOTATION_SENT' || status === 'CANCELLED';
  const storedGstP = Math.round(num(order.gst_amount) * 100);
  const totals = issued
    ? {
        ...computed,
        subtotal: num(order.subtotal),
        itemDiscountTotal: num(order.item_discount_total),
        gstAmount: num(order.gst_amount),
        grandTotal: num(order.grand_total),
        taxable: round2(num(order.grand_total) - num(order.gst_amount)),
        cgst: gstType === 'INTRA_STATE' ? Math.floor(storedGstP / 2) / 100 : 0,
        sgst: gstType === 'INTRA_STATE' ? (storedGstP - Math.floor(storedGstP / 2)) / 100 : 0,
        igst: gstType === 'INTER_STATE' ? num(order.gst_amount) : 0,
      }
    : computed;

  const c = order.customer as Row;
  return {
    id: order.id,
    docType: order.doc_type as DocType,
    docNumber: order.doc_number ?? null,
    status,
    pricingTier: order.pricing_tier,
    gstType,
    notes: order.notes ?? null,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    lockedAt: order.locked_at ?? null,
    validUntil: status === 'QUOTATION_SENT' && order.quoted_at ? quoteValidUntil(order.quoted_at as string) : null,
    revisionOfId: order.revision_of_id ?? null,
    revisionOfNumber: (revision.data as Row | null)?.doc_number ?? null,
    madeBy: (order.maker as { full_name?: string | null } | null)?.full_name ?? null,
    customer: {
      id: c.id,
      name: c.full_name,
      business: c.business_name ?? null,
      mobile: c.mobile_number,
      whatsapp: c.whatsapp_number ?? null,
      gstin: c.gstin ?? null,
      billing: c.billing_address ?? null,
      shipping: c.shipping_address ?? null,
      segment: c.segment as Segment,
    },
    items: lines,
    totals,
    advance: {
      rate: num(order.advance_discount_rate),
      paid: num(order.advance_paid),
      discount: num(order.advance_discount_amount),
      balance: isLockedStatus(status) ? num(order.balance_payable) : totals.grandTotal,
    },
  };
}

export const ORDER_SORTS = { newest: 'Newest first', oldest: 'Oldest first', total: 'Highest total' } as const;
export type OrderSort = keyof typeof ORDER_SORTS;
export type OrderFilters = { group?: string; q?: string; customerId?: string; /** Updated on or after / before (ISO instants). */ since?: string; until?: string; sort?: OrderSort; limit?: number };

/** A quotation within this many days of its validity ending is worth a call. */
const EXPIRING_DAYS = 3;
const DAY = 86_400_000;
/** Issued quotations still valid today whose validity ends within EXPIRING_DAYS: the window their issue date falls in. */
const expiringWindow = (now = Date.now()) => ({ from: new Date(now - QUOTE_VALIDITY_DAYS * DAY).toISOString(), to: new Date(now - (QUOTE_VALIDITY_DAYS - EXPIRING_DAYS) * DAY).toISOString() });
export const ORDER_GROUPS: Record<string, { label: string; statuses: OrderStatus[] }> = {
  // an order left mid stock check (before 028) is still open work: it can go back to draft or be cancelled
  draft: { label: 'Drafts', statuses: ['DRAFT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED'] },
  quotation: { label: 'Sent', statuses: ['QUOTATION_SENT'] },
  expiring: { label: 'Expiring soon', statuses: ['QUOTATION_SENT'] },
  pi: { label: 'Proforma', statuses: ['PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID'] },
  cancelled: { label: 'Cancelled', statuses: ['CANCELLED'] },
};

export type OrderCounts = Record<'draft' | 'quotation' | 'pi' | 'expiring' | 'cancelled', number | null>;

/** How many documents of each kind are in this person's scope (one customer's when named). Single RPC via `062` with head-count fallback. */
export async function countOrders(customerId?: string): Promise<OrderCounts> {
  const [supabase, scope] = await Promise.all([createClient(), orderScope()]);
  const w = expiringWindow();
  const rpcRes = await supabase.rpc('order_status_counts', {
    p_customer_id: customerId ?? null,
    p_expiring_from: w.from,
    p_expiring_to: w.to,
  });
  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const r = rpcRes.data as Partial<Record<keyof OrderCounts, number | string>>;
    const asNum = (v: unknown) => (v == null ? 0 : Number(v));
    return {
      draft: asNum(r.draft),
      quotation: asNum(r.quotation),
      pi: asNum(r.pi),
      expiring: asNum(r.expiring),
      cancelled: asNum(r.cancelled),
    };
  }
  const count = async (group: string) => {
    const { statuses } = ORDER_GROUPS[group];
    let query = supabase.from('orders_quotes').select('id', { count: 'exact', head: true }).in('status', statuses);
    if (scope) query = query.eq('created_by', scope);
    if (customerId) query = query.eq('customer_id', customerId);
    if (group === 'expiring') query = query.gte('quoted_at', w.from).lte('quoted_at', w.to);
    const { count: n, error } = await query;
    return error ? null : (n ?? 0);
  };
  const [draft, quotation, pi, expiring, cancelled] = await Promise.all([count('draft'), count('quotation'), count('pi'), count('expiring'), count('cancelled')]);
  return { draft, quotation, pi, expiring, cancelled };
}

/** Open drafts in this person's scope (their own unless owner or manager), for Home; null when the count could not be read. */
export async function countDraftOrders(): Promise<number | null> {
  const [supabase, scope] = await Promise.all([createClient(), orderScope()]);
  let query = supabase.from('orders_quotes').select('id', { count: 'exact', head: true }).in('status', ORDER_GROUPS.draft.statuses);
  if (scope) query = query.eq('created_by', scope);
  const { count, error } = await query;
  return error ? null : (count ?? 0);
}

/** `priceCheck` (people who create orders): flag drafts and quotations whose saved rates are no longer today's. */
export async function listOrders(f: OrderFilters, priceCheck?: { canViewDp: boolean }): Promise<OrderListRow[]> {
  const [supabase, scope] = await Promise.all([createClient(), orderScope()]);
  let query = supabase
    .from('orders_quotes')
    .select('id, doc_type, doc_number, status, pricing_tier, customer_id, grand_total, updated_at, quoted_at, locked_at, customer:customers(full_name, business_name, segment, mobile_number, whatsapp_number, billing_address), maker:profiles!created_by(full_name)')
    .order(f.sort === 'total' ? 'grand_total' : 'updated_at', { ascending: f.sort === 'oldest' })
    .limit(f.limit ?? 300);

  if (scope) query = query.eq('created_by', scope);
  if (f.customerId) query = query.eq('customer_id', f.customerId);
  const group = f.group ? ORDER_GROUPS[f.group] : undefined;
  if (group) query = query.in('status', group.statuses);
  if (f.group === 'expiring') {
    const w = expiringWindow();
    query = query.gte('quoted_at', w.from).lte('quoted_at', w.to);
  }
  if (f.since) query = query.gte('updated_at', f.since);
  if (f.until) query = query.lte('updated_at', f.until);

  const term = sanitizeSearch(f.q);
  if (term.length >= 2) {
    if (f.customerId) {
      query = query.ilike('doc_number', `%${term}%`);
    } else {
      const { data: found } = await supabase
        .from('customers')
        .select('id')
        .or(`full_name.ilike.%${term}%,business_name.ilike.%${term}%,mobile_number.ilike.%${term}%`)
        .limit(100);
      const ids = ((found ?? []) as Row[]).map((c) => c.id as string);
      // sanitizeSearch leaves no comma, bracket or wildcard in the term, so it cannot change this filter
      query = ids.length ? query.or(`customer_id.in.(${ids.join(',')}),doc_number.ilike.%${term}%`) : query.ilike('doc_number', `%${term}%`);
    }
  }

  const { data } = await query;
  const rows = (data ?? []) as unknown as Row[];
  const counts = new Map<string, number>();
  const lines = new Map<string, (RateLine & { requestedQty: number; promoReservedQty: number })[]>();
  const covers = new Map<string, string>(); // one photo per document, of its first product that has one
  const chunks: string[][] = [];
  for (let i = 0; i < rows.length; i += 100) chunks.push(rows.slice(i, i + 100).map((r) => r.id as string));
  const chunkResults = await Promise.all(
    chunks.map(async (ids) => {
      const r = await supabase
        .from('order_items')
        .select('order_id, product_id, variant_id, requested_qty, promo_reserved_qty, base_unit_price, image_snapshot')
        .in('order_id', ids)
        .order('created_at');
      if (r.error && NO_COLUMN.has(r.error.code ?? '')) {
        return supabase.from('order_items').select('order_id, product_id, variant_id, requested_qty, base_unit_price, image_snapshot').in('order_id', ids).order('created_at');
      }
      return r;
    }),
  );
  for (const { data: items } of chunkResults) {
    for (const it of (items ?? []) as Row[]) {
      counts.set(it.order_id, (counts.get(it.order_id) ?? 0) + 1);
      if (it.image_snapshot && !covers.has(it.order_id)) covers.set(it.order_id, it.image_snapshot);
      const list = lines.get(it.order_id) ?? [];
      list.push({
        productId: it.product_id ?? null,
        variantId: it.variant_id ?? null,
        base: num(it.base_unit_price),
        requestedQty: Number(it.requested_qty ?? 1),
        promoReservedQty: Number(it.promo_reserved_qty ?? 0),
      });
      lines.set(it.order_id, list);
    }
  }
  const drafts = rows.filter((r) => r.status === 'DRAFT').slice(0, 100);
  const [photos, blocked, outdated] = await Promise.all([
    signThumbPaths([...new Set(covers.values())]).catch(() => ({}) as Record<string, string>),
    blockedLineCounts(supabase, drafts.map((r) => ({ id: r.id as string, lines: lines.get(r.id as string) ?? [] }))),
    priceCheck
    ? findOutdatedOrders(
        supabase,
        rows
          .filter((r) => r.status === 'DRAFT' || r.status === 'QUOTATION_SENT')
          .slice(0, 100) // the most recent hundred: an older one still says so when opened
          .map((r) => ({ id: r.id as string, tier: tierFor(r.customer?.segment as Segment, r.pricing_tier as Tier), items: lines.get(r.id as string) ?? [] })),
        priceCheck.canViewDp,
      )
    : new Set<string>(),
  ]);
  return rows.map((r) => ({
    id: r.id,
    docType: r.doc_type,
    docNumber: r.doc_number ?? null,
    status: r.status,
    customerId: r.customer_id,
    customerName: r.customer?.full_name ?? 'Customer',
    customerBusiness: r.customer?.business_name ?? null,
    itemCount: counts.get(r.id) ?? 0,
    grandTotal: num(r.grand_total),
    updatedAt: r.updated_at,
    segment: (r.customer?.segment ?? 'RETAIL') as Segment,
    mobile: r.customer?.mobile_number ?? '',
    whatsapp: r.customer?.whatsapp_number ?? null,
    town: townOf(r.customer?.billing_address), // the address itself stays on the server
    issuedAt: r.quoted_at ?? r.locked_at ?? null,
    validUntil: r.status === 'QUOTATION_SENT' && r.quoted_at ? quoteValidUntil(r.quoted_at) : null,
    outdatedPrices: outdated.has(r.id as string),
    blocked: blocked.get(r.id as string) ?? 0,
    imageUrl: photos[covers.get(r.id as string) ?? ''] ?? null,
    madeBy: r.maker?.full_name ?? null,
  }));
}

/* ----------------------------------------------------------------------------- lifecycle operations */

export type OpResult = { id?: string; docNumber?: string; message?: string; [k: string]: unknown };

/** Draft → Quotation → Revise / Cancel. The database's status machine repeats these rules. */
export async function runOrderOp(profile: SessionProfile, orderId: string, op: OrderOp): Promise<OpResult> {
  const supabase = await createClient();
  const order = await loadOrderRow(supabase, orderId);
  const steps = nextSteps(order.status);

  switch (op.op) {
    case 'update_item': {
      if (!steps.canEdit) throw new OrderError('Items can only be changed while the quotation is a draft.', 409);
      let itemRes = await supabase
        .from('order_items')
        .select('id, product_id, variant_id, requested_qty, promo_reserved_qty, base_unit_price, discount_type, discount_value, gst_rate')
        .eq('id', op.item_id)
        .eq('order_id', orderId)
        .maybeSingle();
      if (itemRes.error && NO_COLUMN.has(itemRes.error.code ?? '')) {
        itemRes = (await supabase
          .from('order_items')
          .select('id, product_id, variant_id, requested_qty, base_unit_price, discount_type, discount_value, gst_rate')
          .eq('id', op.item_id)
          .eq('order_id', orderId)
          .maybeSingle()) as typeof itemRes;
      }
      const item = itemRes.data as Row | null;
      if (!item) throw new OrderError('Item not found.', 404);
      // Inactive, removed and out-of-stock lines cannot grow (they can come down or be removed).
      // Promo lines are checked atomically by the DB trigger (which knows exact remaining stock and returns a precise count).
      if (op.qty > Number(item.requested_qty)) {
        const st = await lineAvailabilityStates(supabase, [
          {
            productId: (item.product_id as string | null) ?? null,
            variantId: (item.variant_id as string | null) ?? null,
            requestedQty: op.qty,
            promoReservedQty: Number(item.promo_reserved_qty ?? 0),
          },
        ]);
        if (st.unavailable.size) throw new OrderError(UNAVAILABLE_QUOTE, 409);
        const promo = st.promoInfo.get(0);
        if (!promo?.isPromo && st.outOfStock.size) throw new OrderError(OUT_OF_STOCK_QUOTE, 409);
      }
      const type = (op.discount_type ?? null) as DiscountType | null;
      const dErr = discountError(num(item.base_unit_price), type, op.discount_value);
      if (dErr) throw new OrderError(dErr, 400);
      if (op.discount_value > 0) {
        assertWithinCap(await discountLimit(profile), { base: num(item.base_unit_price), type, value: op.discount_value }, storedDiscount(item));
      }
      const fig = lineFigures({ base: num(item.base_unit_price), qty: op.qty, discountType: type, discountValue: op.discount_value, gstRate: num(item.gst_rate), gstInclusive: isGstInclusiveTier(order.tier) });
      const { error } = await supabase
        .from('order_items')
        .update({ requested_qty: op.qty, discount_type: op.discount_value > 0 ? type : null, discount_value: type ? op.discount_value : 0, net_unit_price: fig.netUnit, line_total: fig.lineTotal })
        .eq('id', op.item_id);
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return {};
    }
    case 'change_colour': {
      if (!steps.canEdit) throw new OrderError('Colours can only be changed while the quotation is a draft.', 409);
      const { data: lines, error: readError } = await supabase.from('order_items').select('id, product_id, variant_id, requested_qty, base_unit_price, discount_type, discount_value, gst_rate').eq('order_id', orderId);
      if (readError) throw dbFail(readError);
      const item = ((lines ?? []) as Row[]).find((l) => l.id === op.item_id);
      if (!item?.product_id) throw new OrderError('Item not found.', 404);
      if ((lines ?? []).some((l) => l.id !== op.item_id && l.variant_id === op.variant_id)) throw new OrderError('That colour is already on this quotation. Change its quantity instead.', 409);
      const { data: colour } = await supabase.from('product_variants_public').select('id, variant_sku, color_name, images').eq('id', op.variant_id).eq('product_id', item.product_id).maybeSingle();
      if (!colour) throw new OrderError(UNAVAILABLE_QUOTE, 409);
      const st = await lineAvailabilityStates(supabase, [{ productId: item.product_id, variantId: op.variant_id }]);
      if (st.unavailable.size) throw new OrderError(UNAVAILABLE_QUOTE, 409);
      if (st.outOfStock.size) throw new OrderError(OUT_OF_STOCK_QUOTE, 409);
      // The new colour comes at today's price for this customer, read here and never taken from the browser. The discount stays.
      const { data: buyer } = await supabase.from('orders_quotes').select('customer:customers(segment)').eq('id', orderId).maybeSingle();
      const segment = (buyer?.customer as unknown as { segment: Segment } | null)?.segment;
      if (!segment) throw new OrderError('Quotation not found.', 404);
      const tier = tierFor(segment, order.tier);
      if (tier === 'DP' && !canAccess(profile, 'view_dp')) throw new OrderError('Dealer price is not available for your account. Contact your manager.', 403);
      const line: RateLine = { productId: item.product_id, variantId: op.variant_id, base: 0 };
      const rates = await currentRates(supabase, [line], tier === 'DP');
      const base = rates ? rateFor(line, tier, rates) : null;
      if (base === null) throw new OrderError(UNAVAILABLE_QUOTE, 409);
      const type = (item.discount_type as DiscountType | null) ?? null;
      const value = num(item.discount_value);
      const dErr = discountError(base, type, value);
      if (dErr) throw new OrderError(dErr, 400);
      if (value > 0) assertWithinCap(await discountLimit(profile), { base, type, value }, storedDiscount(item));
      const fig = lineFigures({ base, qty: item.requested_qty, discountType: type, discountValue: value, gstRate: num(item.gst_rate), gstInclusive: isGstInclusiveTier(order.tier) });
      const { error } = await supabase
        .from('order_items')
        .update({
          variant_id: colour.id,
          sku_snapshot: colour.variant_sku,
          color_snapshot: colour.color_name ?? null,
          image_snapshot: ((colour.images as string[] | null) ?? [])[0] ?? null,
          base_unit_price: base,
          net_unit_price: fig.netUnit,
          line_total: fig.lineTotal,
        })
        .eq('id', op.item_id)
        .eq('order_id', orderId);
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return {};
    }
    case 'remove_item': {
      if (!steps.canEdit) throw new OrderError('Items can only be removed while the quotation is a draft.', 409);
      const { error } = await supabase.from('order_items').delete().eq('id', op.item_id).eq('order_id', orderId);
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return {};
    }
    case 'set_gst': {
      if (!steps.canEdit) throw new OrderError('The GST type can only be changed while the quotation is a draft.', 409);
      const { error } = await supabase.from('orders_quotes').update({ gst_type: op.gst_type }).eq('id', orderId);
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return {};
    }
    case 'set_notes': {
      if (!steps.canEditNotes) throw new OrderError('This document is read-only.', 409);
      const { error } = await supabase.from('orders_quotes').update({ notes: op.notes || null }).eq('id', orderId);
      if (error) throw dbFail(error);
      return {};
    }
    case 'quote': {
      if (!steps.canQuote) throw new OrderError('Only a draft can become a quotation.', 409);
      let linesRes = await supabase.from('order_items').select('product_id, variant_id, requested_qty, promo_reserved_qty, name_snapshot, color_snapshot').eq('order_id', orderId);
      if (linesRes.error && NO_COLUMN.has(linesRes.error.code ?? '')) {
        linesRes = (await supabase.from('order_items').select('product_id, variant_id, requested_qty, name_snapshot, color_snapshot').eq('order_id', orderId)) as typeof linesRes;
      }
      if (linesRes.error) throw dbFail(linesRes.error);
      const lineRows = (linesRes.data ?? []) as Row[];
      const { unavailable: blocked, outOfStock: soldOut } = await lineAvailabilityStates(
        supabase,
        lineRows.map((l) => ({
          productId: (l.product_id as string | null) ?? null,
          variantId: (l.variant_id as string | null) ?? null,
          requestedQty: Number(l.requested_qty ?? 1),
          promoReservedQty: Number(l.promo_reserved_qty ?? 0),
        })),
      );
      const stuck = lineRows.filter((_, i) => blocked.has(i));
      if (stuck.length) {
        const names = stuck.map((l) => (l.color_snapshot ? `${l.name_snapshot as string} (${l.color_snapshot as string})` : (l.name_snapshot as string))).join(', ');
        throw new OrderError(`${names} ${stuck.length === 1 ? 'is' : 'are'} no longer in the catalogue. Change the colour or remove ${stuck.length === 1 ? 'it' : 'them'} before creating the quotation.`, 409);
      }
      const sold = lineRows.filter((_, i) => soldOut.has(i));
      if (sold.length) {
        const names = sold.map((l) => (l.color_snapshot ? `${l.name_snapshot as string} (${l.color_snapshot as string})` : (l.name_snapshot as string))).join(', ');
        throw new OrderError(`${names} ${sold.length === 1 ? 'is' : 'are'} out of stock. Change the colour or remove ${sold.length === 1 ? 'it' : 'them'} before creating the quotation.`, 409);
      }
      await recalcOrder(supabase, orderId);
      const { data, error } = await supabase.rpc('finalize_quotation', { p_order: orderId });
      if (error) throw dbFail(error);
      return { id: orderId, docNumber: (data as Row).doc_number as string };
    }
    case 'reopen': {
      if (!steps.canReopen) throw new OrderError('This quotation is not in a stock check.', 409);
      const { error } = await supabase.rpc('reopen_draft', { p_order: orderId });
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return { id: orderId };
    }
    case 'revise': {
      if (!steps.canRevise) throw new OrderError('Only a quotation can be revised.', 409);
      const { data, error } = await supabase.rpc('create_order_revision', { p_order: orderId });
      if (error) throw dbFail(error);
      const newId = data as unknown as string;
      await recalcOrder(supabase, newId);
      // Keep every line on the revision; flag removed/inactive items vs out-of-stock advance-order items.
      let copiedRes = await supabase.from('order_items').select('product_id, variant_id, requested_qty, promo_reserved_qty').eq('order_id', newId);
      if (copiedRes.error && NO_COLUMN.has(copiedRes.error.code ?? '')) {
        copiedRes = (await supabase.from('order_items').select('product_id, variant_id, requested_qty').eq('order_id', newId)) as typeof copiedRes;
      }
      const states = await lineAvailabilityStates(
        supabase,
        ((copiedRes.data ?? []) as Row[]).map((l) => ({
          productId: (l.product_id as string | null) ?? null,
          variantId: (l.variant_id as string | null) ?? null,
          requestedQty: Number(l.requested_qty ?? 1),
          promoReservedQty: Number(l.promo_reserved_qty ?? 0),
        })),
      );
      if (states.unavailable.size) {
        return { id: newId, message: `${states.unavailable.size} item${states.unavailable.size === 1 ? ' is' : 's are'} no longer in the catalogue. Remove ${states.unavailable.size === 1 ? 'it' : 'them'} before creating the quotation.` };
      }
      return states.outOfStock.size
        ? { id: newId, message: `${states.outOfStock.size} item${states.outOfStock.size === 1 ? ' is' : 's are'} currently out of stock (change the colour or remove before creating the quotation).` }
        : { id: newId };
    }
    case 'cancel': {
      if (!steps.canCancel) throw new OrderError('This quotation can no longer be cancelled.', 409);
      const { error } = await supabase.from('orders_quotes').update({ status: 'CANCELLED' }).eq('id', orderId);
      if (error) throw dbFail(error);
      return { id: orderId };
    }
  }
}

type OrderRow = { id: string; status: OrderStatus; tier: Tier };

async function loadOrderRow(supabase: Sb, id: string): Promise<OrderRow> {
  const scope = await orderScope();
  let query = supabase.from('orders_quotes').select('id, status, pricing_tier').eq('id', id);
  if (scope) query = query.eq('created_by', scope);
  const { data } = await query.maybeSingle();
  if (!data) throw new OrderError('Quotation not found.', 404);
  return { id: data.id as string, status: data.status as OrderStatus, tier: data.pricing_tier as Tier };
}
