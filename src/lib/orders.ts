import 'server-only';
import { cache } from 'react';
import { canAccess } from '@/lib/auth/permissions';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import type { Viewer } from '@/lib/catalogue';
import { isMrpOnlySegment, type Segment } from '@/lib/customer-shared';
import {
  advanceFigures,
  defaultGstType,
  discountError,
  lineFigures,
  maxAdditionalAdvance,
  orderTotals,
  round2,
  type DiscountType,
  type GstType,
} from '@/lib/money';
import { sanitizeSearch, signImagePaths } from '@/lib/products';
import {
  effectiveQty,
  isLockedStatus,
  PRE_LOCK_STATUSES,
  type PriceDrift,
  type DespatchPassStatus,
  type DocType,
  type LinkRow,
  type OrderClaimSummary,
  type OrderDespatchSummary,
  type OrderLine,
  type OrderListRow,
  type OrderStatus,
  type OrderView,
  type PaymentRow,
  type PaymentVerificationStatus,
  type PendingPaymentItem,
  type VerifiedPiExportRow,
} from '@/lib/orders-shared';
import type { AddItemInput, OrderOp } from '@/lib/validation/order';
import { addItemSchema } from '@/lib/validation/order';

/*
 * Orders for sales and admin ONLY (every caller runs authorize/requireRole first; RLS also limits these tables to sales/admin).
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

type Sb = Awaited<ReturnType<typeof createClient>>;
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const num = (v: unknown) => Number(v ?? 0);

/** Postgres exceptions raised on purpose (P0001) carry a message meant for staff; anything else stays generic. */
function dbFail(error: { code?: string; message: string }, fallback = 'Could not save that. Try again.'): OrderError {
  if (error.code === 'P0001') return new OrderError(error.message, 409);
  if (error.code === 'P0002') return new OrderError('Order not found.', 404);
  if (error.code === '42501') return new OrderError('You are not allowed to do that.', 403);
  return new OrderError(fallback, 500);
}

/* ----------------------------------------------------------------------------- settings */

export type OrderSettings = {
  company: { name: string; gstin: string; address: string; state: string; stateCode: string; phone: string; email: string };
  bank: { accountName: string; bankName: string; accountNumber: string; ifsc: string; branch: string; upiId: string };
  disclaimer: string;
  piTerms: string;
  advanceRate: number;
};

export async function getOrderSettings(supabase?: Sb): Promise<OrderSettings> {
  const sb = supabase ?? (await createClient());
  const { data } = await sb.from('app_settings').select('key, value').in('key', ['company_profile', 'company_bank_details', 'quotation_disclaimer', 'pi_terms', 'default_advance_discount_rate']);
  const s = Object.fromEntries((data ?? []).map((r: Row) => [r.key, r.value]));
  const c: Row = s.company_profile ?? {};
  const b: Row = s.company_bank_details ?? {};
  const rate = Number(s.default_advance_discount_rate ?? 10);
  return {
    company: { name: c.name || 'INDFURN', gstin: c.gstin ?? '', address: c.address ?? '', state: c.state || 'Kerala', stateCode: c.state_code || '32', phone: c.phone ?? '', email: c.email ?? '' },
    bank: { accountName: b.account_name ?? '', bankName: b.bank_name ?? '', accountNumber: b.account_number ?? '', ifsc: b.ifsc ?? '', branch: b.branch ?? '', upiId: b.upi_id ?? '' },
    disclaimer: typeof s.quotation_disclaimer === 'string' && s.quotation_disclaimer ? s.quotation_disclaimer : 'Subject to stock availability at the time of order confirmation.',
    piTerms: typeof s.pi_terms === 'string' ? s.pi_terms : '',
    advanceRate: Number.isFinite(rate) ? Math.min(100, Math.max(0, rate)) : 10,
  };
}

/* ----------------------------------------------------------------------------- the open draft */

/** The customer's most recently updated open DRAFT, or null. */
export async function findOpenDraft(supabase: Sb, customerId: string): Promise<{ id: string; gstType: GstType } | null> {
  const { data } = await supabase
    .from('orders_quotes')
    .select('id, gst_type')
    .eq('customer_id', customerId)
    .eq('status', 'DRAFT')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? { id: data.id as string, gstType: data.gst_type as GstType } : null;
}

type DraftItem = { product_id: string | null; variant_id: string | null; requested_qty: number; discount_type: DiscountType | null; discount_value: unknown };

/**
 * The open draft with its lines in one query, shared by the layout's badge and the product page within one render.
 * Reads only: writes use findOpenDraft, which is never memoised.
 */
const readOpenDraft = cache(async (customerId: string): Promise<{ id: string; items: DraftItem[] } | null> => {
  const supabase = await createClient();
  const { data } = await supabase
    .from('orders_quotes')
    .select('id, order_items(product_id, variant_id, requested_qty, discount_type, discount_value)')
    .eq('customer_id', customerId)
    .eq('status', 'DRAFT')
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? { id: data.id as string, items: (data.order_items ?? []) as unknown as DraftItem[] } : null;
});

/** Items in the active customer's open draft (for the Orders badge). */
export async function draftItemCount(customerId: string): Promise<number> {
  return (await readOpenDraft(customerId))?.items.length ?? 0;
}

/** What the negotiation strip needs to prefill: the lines already in the open draft (no prices). */
export async function draftLinesFor(customerId: string, productId: string) {
  const draft = await readOpenDraft(customerId);
  const lines: Record<string, { qty: number; discountType: DiscountType | null; discountValue: number }> = {};
  for (const r of draft?.items ?? []) {
    if (r.product_id === productId && r.variant_id) lines[r.variant_id] = { qty: r.requested_qty, discountType: r.discount_type, discountValue: num(r.discount_value) };
  }
  return { draftId: draft?.id ?? null, itemCount: draft?.items.length ?? 0, lines };
}

/** Recompute and store the draft's totals from its stored lines. */
export async function recalcOrder(supabase: Sb, orderId: string): Promise<void> {
  const [{ data: order }, { data: items }] = await Promise.all([
    supabase.from('orders_quotes').select('gst_type, status').eq('id', orderId).maybeSingle(),
    supabase.from('order_items').select('requested_qty, base_unit_price, net_unit_price, gst_rate').eq('order_id', orderId),
  ]);
  if (!order) throw new OrderError('Order not found.', 404);
  const totals = orderTotals(
    ((items ?? []) as Row[]).map((i) => ({ base: num(i.base_unit_price), qty: i.requested_qty, netUnit: num(i.net_unit_price), gstRate: num(i.gst_rate) })),
    order.gst_type as GstType,
  );
  const { error } = await supabase
    .from('orders_quotes')
    .update({ subtotal: totals.subtotal, item_discount_total: totals.itemDiscountTotal, gst_amount: totals.gstAmount, grand_total: totals.grandTotal, balance_payable: totals.grandTotal })
    .eq('id', orderId);
  if (error) throw dbFail(error);
}

/* ----------------------------------------------------------------------------- add / edit lines */

export async function addItemToDraft(viewer: Viewer, raw: AddItemInput): Promise<{ orderId: string; itemCount: number; updated: boolean }> {
  const input = addItemSchema.parse(raw);
  const customer = viewer.customer;
  if (!customer) throw new OrderError('Start a customer visit before adding to a draft.', 409);
  const supabase = await createClient();

  // Tier comes from the customer's segment, never from the client: retail and architects are MRP-only (dp_price is never selected for them).
  const tier: 'DP' | 'MRP' = isMrpOnlySegment(customer.segment) ? 'MRP' : 'DP';
  if (!canAccess(viewer.profile, 'create_orders')) throw new OrderError('Your account cannot create orders.', 403);
  if (tier === 'DP' && !canAccess(viewer.profile, 'view_dp')) throw new OrderError('Dealer price is not available for your account. Ask your manager.', 403);
  // DP orders read the base table (needs view_dp); MRP orders read products_mrp, which has no dp_price column at all.
  const productQuery =
    tier === 'DP'
      ? supabase.from('products').select('id, sku_code, name, gst_rate, is_active, mrp_price, dp_price')
      : supabase.from('products_mrp').select('id, sku_code, name, gst_rate, is_active, mrp_price');
  const [{ data: product }, { data: variant }] = await Promise.all([
    productQuery.eq('id', input.product_id).eq('is_active', true).maybeSingle(),
    supabase.from('product_variants').select('id, variant_sku, color_name, images, price_delta, is_active').eq('id', input.variant_id).eq('product_id', input.product_id).eq('is_active', true).maybeSingle(),
  ]);
  if (!product || !variant) throw new OrderError('That product or colour is not available.', 404);
  const p = product as unknown as Row;
  const v = variant as unknown as Row;

  const base = round2((tier === 'DP' ? num(p.dp_price) : num(p.mrp_price)) + num(v.price_delta));
  if (!(base >= 0)) throw new OrderError('This product has no price yet.', 409);
  const discountType = (input.discount_type ?? null) as DiscountType | null;
  const dErr = discountError(base, discountType, input.discount_value);
  if (dErr) throw new OrderError(dErr, 400);

  let draft = await findOpenDraft(supabase, customer.customerId);
  if (!draft) {
    const { data: cust } = await supabase.from('customers').select('gstin').eq('id', customer.customerId).maybeSingle();
    const gstType = defaultGstType(cust?.gstin as string | null);
    const { data: created, error } = await supabase
      .from('orders_quotes')
      .insert({ customer_id: customer.customerId, visit_id: customer.visitId, created_by: viewer.profile.id, pricing_tier: tier, gst_type: gstType })
      .select('id')
      .single();
    if (error || !created) throw dbFail(error ?? { message: 'insert failed' });
    draft = { id: created.id as string, gstType };
  }

  const fig = lineFigures({ base, qty: input.qty, discountType, discountValue: input.discount_value, gstRate: num(p.gst_rate) });
  const row = {
    order_id: draft.id,
    product_id: input.product_id,
    variant_id: input.variant_id,
    sku_snapshot: v.variant_sku as string,
    name_snapshot: p.name as string,
    color_snapshot: (v.color_name as string | null) ?? null,
    image_snapshot: ((v.images as string[] | null) ?? [])[0] ?? null,
    requested_qty: input.qty,
    base_unit_price: base,
    discount_type: input.discount_value > 0 ? discountType : null,
    discount_value: input.discount_value,
    net_unit_price: fig.netUnit,
    gst_rate: num(p.gst_rate),
    line_total: fig.lineTotal,
  };

  const { data: existing } = await supabase.from('order_items').select('id').eq('order_id', draft.id).eq('variant_id', input.variant_id).maybeSingle();
  if (existing) {
    const { error } = await supabase.from('order_items').update(row).eq('id', existing.id);
    if (error) throw dbFail(error);
  } else {
    const { error } = await supabase.from('order_items').insert(row);
    if (error) throw dbFail(error);
  }
  await recalcOrder(supabase, draft.id);
  const { count } = await supabase.from('order_items').select('id', { count: 'exact', head: true }).eq('order_id', draft.id);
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
export async function repriceDraftOrder(orderId: string, canViewDp: boolean): Promise<{ orderId: string; updated: number; unavailable: number }> {
  const order = await loadOrder(orderId);
  if (!order) throw new OrderError('Order not found.', 404);
  if (!PRE_LOCK_STATUSES.includes(order.status)) throw new OrderError('Only a draft or quotation can take new prices. A locked PI keeps its own.', 409);
  const tier = tierFor(order.customer.segment, order.pricingTier);
  if (tier === 'DP' && !canViewDp) throw new OrderError('Dealer price is not available for your account. Ask your manager.', 403);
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
  if (!rates) throw new OrderError('Could not read the latest prices. Try again.', 500);

  let updated = 0;
  let unavailable = 0;
  for (const line of rows) {
    const rate = rateFor(line, tier, rates);
    if (rate === null) {
      unavailable++;
      continue;
    }
    if (!hasDrifted(line, rate)) continue;
    const type = (line.row.discount_type as DiscountType | null) ?? null;
    // a flat rupee discount can never be more than the new rate
    const value = type === 'FIXED' ? Math.min(num(line.row.discount_value), rate) : num(line.row.discount_value);
    const fig = lineFigures({ base: rate, qty: line.row.requested_qty as number, discountType: type, discountValue: value, gstRate: num(line.row.gst_rate) });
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

export async function loadOrder(id: string): Promise<OrderView | null> {
  const supabase = await createClient();
  const { data: o } = await supabase
    .from('orders_quotes')
    .select(
      `id, doc_type, doc_number, status, pricing_tier, gst_type, notes, stock_notes, created_at, updated_at, locked_at, verified_at, verified_by, delivered_at, delivered_by, revision_of_id,
       subtotal, item_discount_total, gst_amount, grand_total, advance_paid, advance_discount_rate, advance_discount_amount, balance_payable, advance_payment_mode,
       customer:customers(id, full_name, business_name, mobile_number, whatsapp_number, gstin, billing_address, shipping_address, segment)`,
    )
    .eq('id', id)
    .maybeSingle();
  if (!o) return null;
  const order = o as unknown as Row;
  const status = order.status as OrderStatus;

  const [{ data: items }, { data: pays }, { data: links }, verifier, deliverer, revision, { data: passRow }] = await Promise.all([
    supabase.from('order_items').select('*').eq('order_id', id).order('created_at'),
    supabase.from('order_payments').select('id, mode, amount, reference, utr_number, payment_method, created_at, verified_status, verified_by, verified_at, verification_note').eq('order_id', id).order('created_at'),
    supabase.from('payment_links').select('id, short_url, amount, status, expires_at, created_at, gateway, utr_number').eq('order_id', id).order('created_at', { ascending: false }),
    order.verified_by ? supabase.from('profiles').select('full_name').eq('id', order.verified_by).maybeSingle() : Promise.resolve({ data: null }),
    order.delivered_by ? supabase.from('profiles').select('full_name').eq('id', order.delivered_by).maybeSingle() : Promise.resolve({ data: null }),
    order.revision_of_id ? supabase.from('orders_quotes').select('doc_number').eq('id', order.revision_of_id).maybeSingle() : Promise.resolve({ data: null }),
    // Caller is already RLS-authorized for `order`; despatch_passes has service_role-only table grants.
    createAdminClient()
      .from('despatch_passes')
      .select('id, pass_number, status, vehicle_number, issued_at, exited_at')
      .eq('order_id', id)
      .maybeSingle(),
  ]);

  const payVerifierIds = [...new Set(((pays ?? []) as Row[]).map((p) => p.verified_by as string | null).filter((x): x is string => Boolean(x)))];
  const { data: payVerifiers } = payVerifierIds.length
    ? await supabase.from('profiles').select('id, full_name').in('id', payVerifierIds)
    : { data: [] as Row[] };
  const payVerifierName = new Map(((payVerifiers ?? []) as Row[]).map((p) => [p.id as string, p.full_name as string]));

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
  const urls = await signImagePaths(linePaths.filter((p): p is string => Boolean(p))).catch(() => ({} as Record<string, string>));
  const lines: OrderLine[] = itemRows.map((i, idx) => {
    const qty = effectiveQty(i.requested_qty, i.verified_qty ?? null, status);
    const imgPath = linePaths[idx];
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
    };
  });

  const gstType = order.gst_type as GstType;
  const counted = lines.filter((l) => l.qty > 0);
  const computed = orderTotals(counted.map((l) => ({ base: l.base, qty: l.qty, netUnit: l.netUnit, gstRate: l.gstRate })), gstType);
  // Locked documents show exactly what was stored at lock time.
  const totals = isLockedStatus(status)
    ? { ...computed, subtotal: num(order.subtotal), itemDiscountTotal: num(order.item_discount_total), gstAmount: num(order.gst_amount), grandTotal: num(order.grand_total) }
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
    stockNotes: order.stock_notes ?? null,
    createdAt: order.created_at,
    updatedAt: order.updated_at,
    lockedAt: order.locked_at ?? null,
    verifiedAt: order.verified_at ?? null,
    verifiedBy: (verifier.data as Row | null)?.full_name ?? null,
    deliveredAt: order.delivered_at ?? null,
    deliveredBy: (deliverer.data as Row | null)?.full_name ?? null,
    revisionOfId: order.revision_of_id ?? null,
    revisionOfNumber: (revision.data as Row | null)?.doc_number ?? null,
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
      mode: order.advance_payment_mode ?? null,
    },
    payments: ((pays ?? []) as Row[]).map(
      (p): PaymentRow => ({
        id: p.id,
        mode: p.mode,
        amount: num(p.amount),
        reference: p.reference ?? null,
        utr: p.utr_number ?? null,
        method: p.payment_method ?? null,
        at: p.created_at,
        verifiedStatus: (p.verified_status as PaymentVerificationStatus) ?? 'PENDING',
        verifiedByName: p.verified_by ? (payVerifierName.get(p.verified_by as string) ?? null) : null,
        verifiedAt: (p.verified_at as string | null) ?? null,
        verificationNote: (p.verification_note as string | null) ?? null,
      }),
    ),
    links: ((links ?? []) as Row[]).map(
      (l): LinkRow => ({
        id: l.id,
        shortUrl: l.short_url ?? null,
        amount: num(l.amount),
        // An ACTIVE link past its expiry is expired for every purpose, whether or not a job has flipped the row yet.
        status: l.status === 'ACTIVE' && new Date(l.expires_at).getTime() <= Date.now() ? 'EXPIRED' : l.status,
        expiresAt: l.expires_at,
        createdAt: l.created_at,
        gateway: l.gateway,
        utr: l.utr_number ?? null,
      }),
    ),
    despatchPass: passRow
      ? ({
          passId: (passRow as Row).id,
          passNumber: (passRow as Row).pass_number,
          status: (passRow as Row).status as DespatchPassStatus,
          vehicleNumber: ((passRow as Row).vehicle_number as string | null) ?? null,
          issuedAt: ((passRow as Row).issued_at as string | null) ?? null,
          exitedAt: ((passRow as Row).exited_at as string | null) ?? null,
        } satisfies OrderDespatchSummary)
      : null,
  };
}

export async function loadOrderClaims(orderId: string): Promise<OrderClaimSummary[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('damage_claims')
    .select('id, claim_type, status, sku_scanned, product_id, quantity, notes, logged_by, created_at')
    .eq('order_id', orderId)
    .order('created_at', { ascending: false })
    .limit(50);
  const rows = (data ?? []) as Row[];
  if (rows.length === 0) return [];

  const productIds = [...new Set(rows.map((r) => r.product_id as string | null).filter((x): x is string => Boolean(x)))];
  const peopleIds = [...new Set(rows.map((r) => r.logged_by as string | null).filter((x): x is string => Boolean(x)))];
  const [{ data: products }, { data: people }] = await Promise.all([
    productIds.length ? supabase.from('products_public').select('id, name').in('id', productIds) : Promise.resolve({ data: [] }),
    peopleIds.length ? supabase.from('profiles').select('id, full_name').in('id', peopleIds) : Promise.resolve({ data: [] }),
  ]);
  const prodName = new Map(((products ?? []) as Row[]).map((p) => [p.id as string, p.name as string]));
  const personName = new Map(((people ?? []) as Row[]).map((p) => [p.id as string, p.full_name as string]));

  return rows.map((r) => ({
    id: r.id as string,
    claimType: r.claim_type as string,
    status: r.status as string,
    skuScanned: (r.sku_scanned as string | null) ?? null,
    productName: r.product_id ? (prodName.get(r.product_id as string) ?? null) : null,
    quantity: Math.max(1, Number(r.quantity ?? 1)),
    notes: (r.notes as string | null) ?? null,
    loggedByName: r.logged_by ? (personName.get(r.logged_by as string) ?? null) : null,
    createdAt: r.created_at as string,
  }));
}

export type OrderFilters = { group?: string; docType?: string; q?: string; customerId?: string };
export const ORDER_GROUPS: Record<string, { label: string; statuses: OrderStatus[] }> = {
  draft: { label: 'Drafts', statuses: ['DRAFT'] },
  quotation: { label: 'Quotations', statuses: ['QUOTATION_SENT'] },
  stock: { label: 'Stock checks', statuses: ['PENDING_STOCK_CHECK', 'STOCK_VERIFIED'] },
  pi: { label: 'Locked PIs', statuses: ['PI_LOCKED'] },
  paid: { label: 'Paid', statuses: ['ADVANCE_PAID', 'FULLY_PAID'] },
  cancelled: { label: 'Cancelled', statuses: ['CANCELLED'] },
};

/** `priceCheck` (people who create orders): flag drafts and quotations whose saved rates are no longer today's. */
export async function listOrders(f: OrderFilters, priceCheck?: { canViewDp: boolean }): Promise<OrderListRow[]> {
  const supabase = await createClient();
  let query = supabase
    .from('orders_quotes')
    .select('id, doc_type, doc_number, status, pricing_tier, customer_id, grand_total, balance_payable, delivered_at, updated_at, customer:customers(full_name, business_name, segment)')
    .order('updated_at', { ascending: false })
    .limit(300);

  if (f.customerId) query = query.eq('customer_id', f.customerId);
  const group = f.group ? ORDER_GROUPS[f.group] : undefined;
  if (group) query = query.in('status', group.statuses);
  if (f.docType && ['DRAFT', 'QUOTATION', 'PI'].includes(f.docType)) query = query.eq('doc_type', f.docType);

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
      if (ids.length === 0) return [];
      query = query.in('customer_id', ids);
    }
  }

  const { data } = await query;
  const rows = (data ?? []) as unknown as Row[];
  const counts = new Map<string, number>();
  const lines = new Map<string, RateLine[]>();
  for (let i = 0; i < rows.length; i += 100) {
    const ids = rows.slice(i, i + 100).map((r) => r.id as string);
    const { data: items } = await supabase.from('order_items').select('order_id, product_id, variant_id, base_unit_price').in('order_id', ids);
    for (const it of (items ?? []) as Row[]) {
      counts.set(it.order_id, (counts.get(it.order_id) ?? 0) + 1);
      const list = lines.get(it.order_id) ?? [];
      list.push({ productId: it.product_id ?? null, variantId: it.variant_id ?? null, base: num(it.base_unit_price) });
      lines.set(it.order_id, list);
    }
  }
  const outdated = priceCheck
    ? await findOutdatedOrders(
        supabase,
        rows
          .filter((r) => r.status === 'DRAFT' || r.status === 'QUOTATION_SENT')
          .slice(0, 100) // the most recent hundred: an older one still says so when opened
          .map((r) => ({ id: r.id as string, tier: tierFor(r.customer?.segment as Segment, r.pricing_tier as Tier), items: lines.get(r.id as string) ?? [] })),
        priceCheck.canViewDp,
      )
    : new Set<string>();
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
    balance: num(r.balance_payable),
    deliveredAt: r.delivered_at ?? null,
    updatedAt: r.updated_at,
    outdatedPrices: outdated.has(r.id as string),
  }));
}

export async function countPendingPaymentVerifications(): Promise<number> {
  const supabase = await createClient();
  const { count } = await supabase.from('order_payments').select('id', { count: 'exact', head: true }).eq('verified_status', 'PENDING');
  return count ?? 0;
}

export async function listPaymentsToVerify(statusFilter: 'PENDING' | 'VERIFIED' | 'REJECTED' | 'ALL' = 'PENDING'): Promise<PendingPaymentItem[]> {
  const supabase = await createClient();
  let query = supabase
    .from('order_payments')
    .select('id, order_id, mode, amount, reference, utr_number, payment_method, created_at, recorded_by, verified_status, verified_by, verified_at, verification_note')
    .order('created_at', { ascending: false })
    .limit(200);
  if (statusFilter !== 'ALL') query = query.eq('verified_status', statusFilter);

  const { data } = await query;
  const rows = (data ?? []) as Row[];
  if (!rows.length) return [];

  const orderIds = [...new Set(rows.map((r) => r.order_id as string))];
  const personIds = [...new Set(rows.flatMap((r) => [r.recorded_by as string | null, r.verified_by as string | null]).filter((x): x is string => Boolean(x)))];
  const [{ data: orders }, { data: people }] = await Promise.all([
    supabase
      .from('orders_quotes')
      .select('id, doc_number, status, customer:customers(full_name, business_name)')
      .in('id', orderIds),
    personIds.length ? supabase.from('profiles').select('id, full_name').in('id', personIds) : Promise.resolve({ data: [] as Row[] }),
  ]);

  const orderMap = new Map(((orders ?? []) as Row[]).map((o) => [o.id as string, o]));
  const personMap = new Map(((people ?? []) as Row[]).map((p) => [p.id as string, p.full_name as string]));

  return rows
    .filter((r) => orderMap.has(r.order_id as string))
    .map((r) => {
      const o = orderMap.get(r.order_id as string)!;
      const c = (o.customer ?? {}) as Row;
      return {
        paymentId: r.id as string,
        orderId: r.order_id as string,
        docNumber: (o.doc_number as string | null) ?? 'PI',
        orderStatus: o.status as OrderStatus,
        customerName: (c.full_name as string | null) ?? 'Customer',
        customerBusiness: (c.business_name as string | null) ?? null,
        mode: r.mode as PaymentRow['mode'],
        amount: num(r.amount),
        reference: (r.reference as string | null) ?? null,
        utr: (r.utr_number as string | null) ?? null,
        method: (r.payment_method as string | null) ?? null,
        recordedByName: r.recorded_by ? (personMap.get(r.recorded_by as string) ?? null) : null,
        recordedAt: r.created_at as string,
        verifiedStatus: (r.verified_status as PaymentVerificationStatus) ?? 'PENDING',
        verifiedByName: r.verified_by ? (personMap.get(r.verified_by as string) ?? null) : null,
        verifiedAt: (r.verified_at as string | null) ?? null,
        verificationNote: (r.verification_note as string | null) ?? null,
      };
    });
}

export async function verifyOrderPayment(paymentId: string, status: 'VERIFIED' | 'REJECTED', note?: string | null) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('verify_order_payment', {
    p_payment_id: paymentId,
    p_status: status,
    p_note: note?.trim() ? note.trim().slice(0, 500) : null,
  });
  if (error) throw dbFail(error, 'Could not update payment verification.');
  return data as { payment_id: string; order_id: string; verified_status: PaymentVerificationStatus; despatch_pass_id: string | null };
}

/** Owner or a manager sends a locked PI to Warehouse Despatch without waiting for Accounts. Idempotent in the database. */
export async function sendOrderToWarehouse(orderId: string, note?: string | null) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('send_order_to_warehouse', {
    p_order_id: orderId,
    p_note: note?.trim() ? note.trim().slice(0, 500) : null,
  });
  if (error) throw dbFail(error, 'Could not send this PI to the warehouse.');
  return data as { order_id: string; pass_number: string; status: DespatchStage; created: boolean };
}

export type DespatchStage = 'READY_FOR_PACKING' | 'PACKING' | 'LOADED_GATE_PASS_ISSUED' | 'EXITED_GATE';
export type OrderDespatchStatus = { passNumber: string; status: DespatchStage; sentByOffice: boolean };

/** Pass number and stage only: no price, no person. Null while the order is not with the warehouse yet. */
export async function getOrderDespatchStatus(orderId: string): Promise<OrderDespatchStatus | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('get_order_despatch_status', { p_order_id: orderId });
  if (error || !data) return null;
  const d = data as { pass_number: string; status: DespatchStage; sent_by_office: boolean };
  return { passNumber: d.pass_number, status: d.status, sentByOffice: Boolean(d.sent_by_office) };
}

export async function listVerifiedPisForExport(): Promise<VerifiedPiExportRow[]> {
  const supabase = await createClient();
  const { data: orders } = await supabase
    .from('orders_quotes')
    .select('id, doc_number, status, locked_at, grand_total, advance_paid, balance_payable, customer:customers(full_name, business_name, gstin)')
    .eq('doc_type', 'PI')
    .in('status', ['PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID'])
    .order('locked_at', { ascending: false, nullsFirst: false })
    .limit(500);

  const orderRows = (orders ?? []) as unknown as Row[];
  if (!orderRows.length) return [];
  const orderIds = orderRows.map((o) => o.id as string);

  const [{ data: pays }, { data: passes }] = await Promise.all([
    supabase
      .from('order_payments')
      .select('order_id, mode, amount, reference, utr_number, verified_status, verified_by, verified_at, created_at')
      .in('order_id', orderIds)
      .eq('verified_status', 'VERIFIED')
      .order('verified_at', { ascending: false, nullsFirst: false }),
    createAdminClient()
      .from('despatch_passes')
      .select('order_id, pass_number, status')
      .in('order_id', orderIds),
  ]);

  const verifiedPays = (pays ?? []) as Row[];
  if (!verifiedPays.length) return [];

  const verifierIds = [...new Set(verifiedPays.map((p) => p.verified_by as string | null).filter((x): x is string => Boolean(x)))];
  const { data: profiles } = verifierIds.length ? await supabase.from('profiles').select('id, full_name').in('id', verifierIds) : { data: [] as Row[] };
  const profileName = new Map(((profiles ?? []) as Row[]).map((p) => [p.id as string, p.full_name as string]));

  const paysByOrder = new Map<string, Row[]>();
  for (const p of verifiedPays) {
    const oid = p.order_id as string;
    const list = paysByOrder.get(oid) ?? [];
    list.push(p);
    paysByOrder.set(oid, list);
  }
  const passByOrder = new Map(((passes ?? []) as Row[]).map((d) => [d.order_id as string, d]));

  const out: VerifiedPiExportRow[] = [];
  for (const o of orderRows) {
    const opList = paysByOrder.get(o.id as string);
    if (!opList?.length) continue;
    const latest = opList[0];
    const verifiedTotal = round2(opList.reduce((sum, p) => sum + num(p.amount), 0));
    const c = (o.customer ?? {}) as Row;
    const dp = passByOrder.get(o.id as string);
    out.push({
      piNumber: (o.doc_number as string | null) ?? 'PI',
      piStatus: o.status as OrderStatus,
      lockedAt: (o.locked_at as string | null) ?? null,
      customerName: (c.full_name as string | null) ?? 'Customer',
      customerBusiness: (c.business_name as string | null) ?? null,
      customerGstin: (c.gstin as string | null) ?? null,
      grandTotal: num(o.grand_total),
      verifiedAmount: verifiedTotal,
      advancePaid: num(o.advance_paid),
      balancePayable: num(o.balance_payable),
      latestMode: String(latest.mode ?? ''),
      latestReference: (latest.utr_number as string | null) || (latest.reference as string | null) || '',
      verifiedAt: (latest.verified_at as string | null) ?? (latest.created_at as string | null) ?? null,
      verifiedBy: latest.verified_by ? (profileName.get(latest.verified_by as string) ?? 'Online gateway') : 'Online gateway',
      despatchPassNumber: dp ? (dp.pass_number as string) : null,
      despatchStatus: dp ? (dp.status as string) : null,
    });
  }
  return out;
}

/* ----------------------------------------------------------------------------- lifecycle operations */

export type OpResult = { id?: string; docNumber?: string; message?: string; [k: string]: unknown };

export async function runOrderOp(orderId: string, op: OrderOp): Promise<OpResult> {
  const supabase = await createClient();
  const order = await loadOrderRow(supabase, orderId);

  switch (op.op) {
    case 'update_item': {
      requireStatus(order, ['DRAFT'], 'Items can only be changed while the order is a draft.');
      const { data: item } = await supabase.from('order_items').select('id, base_unit_price, gst_rate').eq('id', op.item_id).eq('order_id', orderId).maybeSingle();
      if (!item) throw new OrderError('Item not found.', 404);
      const type = (op.discount_type ?? null) as DiscountType | null;
      const dErr = discountError(num(item.base_unit_price), type, op.discount_value);
      if (dErr) throw new OrderError(dErr, 400);
      const fig = lineFigures({ base: num(item.base_unit_price), qty: op.qty, discountType: type, discountValue: op.discount_value, gstRate: num(item.gst_rate) });
      const { error } = await supabase
        .from('order_items')
        .update({ requested_qty: op.qty, discount_type: op.discount_value > 0 ? type : null, discount_value: op.discount_value, net_unit_price: fig.netUnit, line_total: fig.lineTotal })
        .eq('id', op.item_id);
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return {};
    }
    case 'remove_item': {
      requireStatus(order, ['DRAFT'], 'Items can only be removed while the order is a draft.');
      const { error } = await supabase.from('order_items').delete().eq('id', op.item_id).eq('order_id', orderId);
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return {};
    }
    case 'set_gst': {
      requireStatus(order, ['DRAFT'], 'The GST type can only be changed while the order is a draft.');
      const { error } = await supabase.from('orders_quotes').update({ gst_type: op.gst_type }).eq('id', orderId);
      if (error) throw dbFail(error);
      await recalcOrder(supabase, orderId);
      return {};
    }
    case 'set_notes': {
      requireStatus(order, ['DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED', 'PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID'], 'This order is cancelled.');
      const { error } = await supabase.from('orders_quotes').update({ notes: op.notes || null }).eq('id', orderId);
      if (error) throw dbFail(error);
      return {};
    }
    case 'quote': {
      requireStatus(order, ['DRAFT'], 'Only a draft can become a quotation.');
      await recalcOrder(supabase, orderId);
      const { data, error } = await supabase.rpc('finalize_quotation', { p_order: orderId });
      if (error) throw dbFail(error);
      return { id: orderId, docNumber: (data as Row).doc_number as string };
    }
    case 'request_stock': {
      requireStatus(order, ['DRAFT'], 'Only a draft can go for stock verification.');
      await recalcOrder(supabase, orderId);
      const { error } = await supabase.rpc('request_stock_check', { p_order: orderId });
      if (error) throw dbFail(error);
      return { id: orderId };
    }
    case 'reopen': {
      const { error } = await supabase.rpc('reopen_draft', { p_order: orderId });
      if (error) throw dbFail(error);
      return { id: orderId };
    }
    case 'confirm_stock': {
      requireStatus(order, ['PENDING_STOCK_CHECK'], 'Request a stock check first.');
      const { data: items } = await supabase.from('order_items').select('id, requested_qty, base_unit_price, net_unit_price, gst_rate').eq('order_id', orderId);
      const rows = (items ?? []) as Row[];
      const byId = new Map(op.items.map((i) => [i.id, i.verified_qty]));
      if (rows.length !== op.items.length || rows.some((r) => !byId.has(r.id))) throw new OrderError('Check every item before confirming.', 400);
      const lines = rows.map((r) => {
        const verified = byId.get(r.id)!;
        if (verified > r.requested_qty) throw new OrderError(`Verified quantity cannot be more than the ${r.requested_qty} requested.`, 400);
        return { id: r.id as string, verified, base: num(r.base_unit_price), netUnit: num(r.net_unit_price), gstRate: num(r.gst_rate) };
      });
      const totals = orderTotals(lines.map((l) => ({ base: l.base, qty: l.verified, netUnit: l.netUnit, gstRate: l.gstRate })), order.gst_type);
      const payload = lines.map((l) => ({ id: l.id, verified_qty: l.verified, line_total: round2(l.netUnit * l.verified) }));
      const { error } = await supabase.rpc('confirm_stock_verified', {
        p_order: orderId,
        p_items: payload,
        p_totals: { subtotal: totals.subtotal, item_discount_total: totals.itemDiscountTotal, gst_amount: totals.gstAmount, grand_total: totals.grandTotal },
        p_notes: op.notes ?? null,
      });
      if (error) throw dbFail(error);
      return { id: orderId };
    }
    case 'lock': {
      const { data, error } = await supabase.rpc('lock_pi', { p_order: orderId });
      if (error) throw dbFail(error);
      return { id: orderId, docNumber: (data as Row).doc_number as string };
    }
    case 'revise': {
      const { data, error } = await supabase.rpc('create_order_revision', { p_order: orderId });
      if (error) throw dbFail(error);
      const newId = data as unknown as string;
      await recalcOrder(supabase, newId);
      return { id: newId };
    }
    case 'cancel': {
      requireStatus(order, ['DRAFT', 'QUOTATION_SENT', 'PENDING_STOCK_CHECK', 'STOCK_VERIFIED', 'PI_LOCKED'], 'This order can no longer be cancelled.');
      const { error } = await supabase.from('orders_quotes').update({ status: 'CANCELLED' }).eq('id', orderId);
      if (error) throw dbFail(error);
      // A cancelled order must not leave a payable link behind.
      await createAdminClient().from('payment_links').update({ status: 'CANCELLED' }).eq('order_id', orderId).eq('status', 'ACTIVE');
      return { id: orderId };
    }
    case 'mark_delivered': {
      const { data, error } = await supabase.rpc('mark_order_delivered', { p_order: orderId });
      if (error) throw dbFail(error);
      return { id: orderId, ...(data as Row) };
    }
    case 'record_advance': {
      requireStatus(order, ['PI_LOCKED', 'ADVANCE_PAID'], 'Advances can be recorded on a locked PI only.');
      assertAdvanceFits(order, op.amount);
      const { data, error } = await supabase.rpc('apply_advance', {
        p_order: orderId,
        p_amount: op.amount,
        p_mode: op.mode,
        p_reference: op.reference ?? null,
      });
      if (error) throw dbFail(error);
      return { id: orderId, ...(data as Row) };
    }
  }
}

type OrderRow = { id: string; status: OrderStatus; gst_type: GstType; grand_total: number; advance_paid: number; advance_discount_rate: number };

async function loadOrderRow(supabase: Sb, id: string): Promise<OrderRow> {
  const { data } = await supabase.from('orders_quotes').select('id, status, gst_type, grand_total, advance_paid, advance_discount_rate').eq('id', id).maybeSingle();
  if (!data) throw new OrderError('Order not found.', 404);
  const d = data as Row;
  return { id: d.id, status: d.status, gst_type: d.gst_type, grand_total: num(d.grand_total), advance_paid: num(d.advance_paid), advance_discount_rate: num(d.advance_discount_rate) };
}

function requireStatus(order: OrderRow, allowed: OrderStatus[], message: string) {
  if (!allowed.includes(order.status)) throw new OrderError(message, 409);
}

/** Server-side overpayment guard (the database repeats it). */
export function assertAdvanceFits(order: { grand_total: number; advance_paid: number; advance_discount_rate: number }, amount: number) {
  const f = advanceFigures(order.grand_total, order.advance_paid, amount, order.advance_discount_rate);
  if (f.overpaid) {
    const room = maxAdditionalAdvance(order.grand_total, order.advance_paid, order.advance_discount_rate);
    throw new OrderError(`That is more than this order needs. The most you can take now is ${room.toFixed(2)}.`, 409);
  }
}

export async function loadOrderRowForPayments(supabase: Sb, id: string) {
  const row = await loadOrderRow(supabase, id);
  return row;
}

