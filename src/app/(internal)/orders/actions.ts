'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { authorizePermission, requirePermission } from '@/lib/auth/session';
import { canAccess, ownSalesScope } from '@/lib/auth/permissions';
import { getViewer } from '@/lib/catalogue';
import { activateVisit } from '@/lib/customer-session';
import { closeVisit, startVisit } from '@/lib/visit-lock';
import { isB2B, SESSION_BRANDS, type HealthStatus, type Segment, type SessionBrand } from '@/lib/customer-shared';
import { addItemToDraft, findOpenDraft, getOrderSettings, loadOrder, ORDER_GROUPS, OrderError, repriceDraftOrder } from '@/lib/orders';
import { hasPaymentDetails, nextSteps, type OrderPreview } from '@/lib/orders-shared';
import { saveSearch } from '@/lib/search-cookie';
import { createClient } from '@/lib/supabase/server';
import { MAX_SHORTLIST } from '@/lib/shortlist-storage';
import { isVariantOutOfStock } from '@/lib/specs';
import type { ActionResult } from '@/lib/utils';
import { SIGNED_OUT_ERROR } from '@/lib/auth/messages';

const uuid = z.string().uuid();

const searchTerm = z.string().trim().max(60).catch('');

/** The Orders search box. It accepts a mobile number, so the term arrives in the POST body and never reaches the URL. */
export async function searchOrders(form: FormData): Promise<void> {
  const profile = await requirePermission('create_orders');
  const q = searchTerm.parse(form.get('q') ?? '');
  await saveSearch('orders', profile.id, q);
  const params = new URLSearchParams();
  const group = searchTerm.parse(form.get('status') ?? '');
  if (ORDER_GROUPS[group]) params.set('status', group);
  if (form.get('all') === '1') params.set('all', '1');
  if (q) params.set('s', '1');
  const qs = params.toString();
  redirect(qs ? `/orders?${qs}` : '/orders');
}

/** The on-screen preview of a draft: the same document the page shows, read again so it holds the last saved change. */
export async function loadOrderPreview(orderId: unknown): Promise<ActionResult<OrderPreview>> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  const parsed = uuid.safeParse(orderId);
  const order = parsed.success ? await loadOrder(parsed.data) : null; // own orders only for a salesperson (048)
  if (!order) return { ok: false, error: 'This quotation could not be found. Refresh the page and try again.' };
  const c = order.customer;
  const { bank } = await getOrderSettings();
  return {
    ok: true,
    data: {
      customerName: c.business || c.name,
      contact: c.business ? c.name : null,
      isB2B: isB2B(c.segment),
      canCreate: nextSteps(order.status).canQuote,
      items: order.items,
      totals: order.totals,
      gstType: order.gstType,
      askDelivery: !c.gstin,
      bankMissing: hasPaymentDetails(bank) ? null : auth.profile.role === 'super_admin' ? 'owner' : 'ask',
      notes: order.notes,
      blocked: order.items.filter((l) => l.unavailable || l.outOfStock).length,
    },
  };
}

/**
 * "Repeat" on the phone-order card: copy an earlier document's products, colours and quantities into the customer's open
 * draft (a fresh one when none is open), at TODAY's prices for their segment. Retail and architect customers stay MRP-only:
 * every line goes through addItemToDraft, which picks the tier from the stored segment (never from the client), and the
 * database tier triggers check it again. Discounts are not copied (they were agreed for that deal). Starts a PHONE visit
 * for the customer, so the draft opens straight after.
 */
export async function repeatOrderToDraft(orderId: string): Promise<ActionResult<{ redirect: string; added: number; skipped: number; already: number }>> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  if (!canAccess(auth.profile, 'manage_customers')) return { ok: false, error: 'Your account cannot attend customers.' };
  if (!uuid.safeParse(orderId).success) return { ok: false, error: 'This quotation could not be found. Refresh the page and try again.' };

  const supabase = await createClient();
  // RLS decides who reads the order and its customer; a salesperson repeats their own orders only (048).
  const scope = ownSalesScope(auth.profile);
  let sourceQuery = supabase.from('orders_quotes').select('id, customer_id').eq('id', orderId);
  if (scope) sourceQuery = sourceQuery.eq('created_by', scope);
  const { data: source } = await sourceQuery.maybeSingle();
  if (!source) return { ok: false, error: 'Quotation not found.' };
  const [{ data: customer }, { data: items }] = await Promise.all([
    supabase.from('customers').select('id, full_name, business_name, segment, gst_health_status, default_brand_view').eq('id', source.customer_id).maybeSingle(),
    supabase.from('order_items').select('product_id, variant_id, requested_qty').eq('order_id', orderId).order('created_at', { ascending: true }),
  ]);
  if (!customer) return { ok: false, error: 'Customer not found.' };
  const lines = ((items ?? []) as { product_id: string | null; variant_id: string | null; requested_qty: number }[]).filter((l) => l.product_id && l.variant_id);
  if (!lines.length) return { ok: false, error: 'That quotation has no products that can be repeated.' };
  // (054) What can still be ordered is known before anything changes: no visit is switched for an order that cannot repeat.
  const [prodRes, varRes] = await Promise.all([
    (async () => {
      const r = await supabase
        .from('products_public')
        .select('id, is_active, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants')
        .in('id', [...new Set(lines.map((l) => l.product_id!))]);
      return r.error && (r.error.code === '42703' || r.error.code === 'PGRST204')
        ? supabase.from('products_public').select('id, is_active, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants').in('id', [...new Set(lines.map((l) => l.product_id!))])
        : r;
    })(),
    (async () => {
      const r = await supabase
        .from('product_variants_public')
        .select('id, promo_stock')
        .in('id', [...new Set(lines.map((l) => l.variant_id!))]);
      return r.error && (r.error.code === '42703' || r.error.code === 'PGRST204')
        ? supabase.from('product_variants_public').select('id').in('id', [...new Set(lines.map((l) => l.variant_id!))])
        : r;
    })(),
  ]);
  if (prodRes.error || varRes.error) return { ok: false, error: 'Unable to check stock. Please try again.' };
  const productSpecs = new Map(
    ((prodRes.data ?? []) as { id: string; is_active: boolean; is_promo?: boolean; availability: string | null; out_of_stock_variants: unknown }[])
      .filter((p) => p.is_active)
      .map((p) => [p.id, p]),
  );
  const liveColours = new Map(((varRes.data ?? []) as { id: string; promo_stock?: number | null }[]).map((v) => [v.id, v.promo_stock ?? null]));
  const repeatable = lines.filter((l) => {
    const p = productSpecs.get(l.product_id!);
    if (!p || !liveColours.has(l.variant_id!)) return false;
    if (p.is_promo === true) return Math.max(0, Number(liveColours.get(l.variant_id!) ?? 0)) > 0;
    return true;
  });
  if (!repeatable.length) return { ok: false, error: 'None of those products can be ordered today.' };

  const segment = customer.segment as Segment;
  const usual: SessionBrand = (customer.default_brand_view as SessionBrand | null) ?? 'BOTH'; // the catalogue last chosen for them
  const visit = await startVisit(supabase, customer.id as string, usual, 'PHONE');
  if (!visit.ok) return visit;
  const { visitId, brand } = visit;
  await activateVisit(customer.id, visitId, brand, segment);

  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: SIGNED_OUT_ERROR };
  // The visit cookie was set in this request, so name the customer explicitly (segment re-read above through RLS).
  const asCustomer = {
    ...viewer,
    customer: {
      customerId: customer.id as string,
      visitId,
      brand,
      full_name: customer.full_name as string,
      business_name: (customer.business_name as string | null) ?? null,
      segment,
      gst_health_status: customer.gst_health_status as HealthStatus,
    },
  };

  let draftId = (await findOpenDraft(supabase, customer.id))?.id ?? null;
  // A colour already on the open draft keeps its negotiated quantity and discount: adding it again would overwrite them.
  const { data: onDraftRows } = draftId ? await supabase.from('order_items').select('variant_id').eq('order_id', draftId) : { data: [] };
  const onDraft = new Set(((onDraftRows ?? []) as { variant_id: string | null }[]).map((r) => r.variant_id));
  let added = 0;
  let skipped = lines.length - repeatable.length;
  let already = 0;
  for (const l of repeatable) {
    if (onDraft.has(l.variant_id)) {
      already++;
      continue;
    }
    try {
      const r = await addItemToDraft(asCustomer, { product_id: l.product_id!, variant_id: l.variant_id!, qty: l.requested_qty, discount_type: null, discount_value: 0 });
      draftId = r.orderId;
      added++;
    } catch (e) {
      if (e instanceof OrderError && e.status < 500) skipped++; // discontinued product or colour, no price yet, no DP rights
      else throw e;
    }
  }
  revalidatePath('/', 'layout');
  if (!draftId || (!added && !already)) return { ok: false, error: 'None of those products can be ordered today.' };
  return { ok: true, data: { redirect: `/orders/${draftId}`, added, skipped, already } };
}

const shortlistQuoteSchema = z.object({
  customerId: uuid.optional(),
  brand: z.enum(SESSION_BRANDS).optional(),
  items: z.array(z.object({ productId: uuid, variantId: uuid.optional(), qty: z.number().int().min(1).max(999).optional() })).min(1).max(MAX_SHORTLIST),
});

/**
 * "Create quotation" from the shortlist: each piece, at the quantity set there (else its usual start), on the customer's open draft (a fresh one when none is open). Uses
 * the visit in session, else starts a showroom visit for the chosen customer. The browser names products, colours and quantities only;
 * addItemToDraft takes the tier and every price from the database. A piece already on the draft is left alone, because
 * adding it again would overwrite the quantity and discount set there.
 */
export async function startQuoteFromShortlist(input: unknown): Promise<ActionResult<{ redirect: string; added: number; already: number; skipped: number; outOfStock: number }>> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  if (!canAccess(auth.profile, 'manage_customers')) return { ok: false, error: 'Your account cannot attend customers.' };
  const parsed = shortlistQuoteSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: `A quotation takes 1 to ${MAX_SHORTLIST} shortlisted products.` };
  const { customerId, items } = parsed.data;

  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: SIGNED_OUT_ERROR };
  if (viewer.present) return { ok: false, error: 'End the presentation to create a quotation.' };

  const supabase = await createClient();
  // Products that went out of stock after they were shortlisted (the shortlist lives in the browser): the price-free view says so.
  // If this read fails the quote is not made: addItemToDraft re-checks every line, but a failed read must not look like "in stock".
  const [stockRes, variantRes] = await Promise.all([
    (async () => {
      const r = await supabase
        .from('products_public')
        .select('id, is_active, is_promo, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants')
        .in('id', items.map((i) => i.productId));
      return r.error && (r.error.code === '42703' || r.error.code === 'PGRST204')
        ? supabase.from('products_public').select('id, is_active, availability:specs->>availability, out_of_stock_variants:specs->out_of_stock_variants').in('id', items.map((i) => i.productId))
        : r;
    })(),
    // The price-free view: only the ids and promo stock of live colours are needed here.
    (async () => {
      const r = await supabase
        .from('product_variants_public')
        .select('id, product_id, is_hero, promo_stock')
        .in('product_id', items.map((i) => i.productId))
        .order('is_hero', { ascending: false })
        .order('variant_sku', { ascending: true });
      return r.error && (r.error.code === '42703' || r.error.code === 'PGRST204')
        ? supabase.from('product_variants_public').select('id, product_id, is_hero').in('product_id', items.map((i) => i.productId)).order('is_hero', { ascending: false }).order('variant_sku', { ascending: true })
        : r;
    })(),
  ]);
  if (stockRes.error || variantRes.error) return { ok: false, error: 'Unable to check stock. Please try again.' };
  const stock = (stockRes.data ?? []) as { id: string; is_active: boolean; is_promo?: boolean; availability: string | null; out_of_stock_variants: unknown }[];
  const stockById = new Map(stock.map((p) => [p.id, p]));
  const variants = (variantRes.data ?? []) as { id: string; product_id: string; promo_stock?: number | null }[];
  const isOos = (prod: (typeof stock)[number], v: (typeof variants)[number]) =>
    prod.is_promo === true ? Math.max(0, Number(v.promo_stock ?? 0)) <= 0 : isVariantOutOfStock(prod, v.id);
  const resolveItem = (item: { productId: string; variantId?: string }) => {
    const prod = stockById.get(item.productId);
    if (!prod || !prod.is_active) return { state: 'gone' as const };
    const live = variants.filter((v) => v.product_id === item.productId);
    if (!live.length) return { state: 'gone' as const };
    if (item.variantId) {
      const chosen = live.find((v) => v.id === item.variantId);
      if (chosen) {
        return { state: 'ok' as const, variantId: chosen.id, picked: true, oos: isOos(prod, chosen) };
      }
    }
    const chosen = live.find((v) => !isOos(prod, v)) ?? live[0];
    return { state: 'ok' as const, variantId: chosen.id, picked: false, oos: isOos(prod, chosen) };
  };
  const resolved = items.map(resolveItem);
  const quotableCount = resolved.filter((r) => r.state === 'ok').length;
  // Nothing live left to quote: refuse before a visit is started for the chosen customer.
  if (!quotableCount) {
    return { ok: false, error: 'None of those products can be ordered today.' };
  }

  let customer = viewer.customer;
  if (customerId && customer?.customerId !== customerId) {
    const read = () => supabase.from('customers').select('id, full_name, business_name, segment, gst_health_status, default_brand_view').eq('id', customerId).maybeSingle();
    // Null for a colleague's customer found by their exact number (048): RLS opens the row once the visit is this person's.
    const { data: known } = await read();
    const usual: SessionBrand = (known?.default_brand_view as SessionBrand | null) ?? parsed.data.brand ?? 'BOTH';
    const visit = await startVisit(supabase, customerId, usual, 'SHOWROOM');
    if (!visit.ok) return visit;
    const { visitId, brand } = visit;
    const row = known ?? (await read()).data;
    if (!row) {
      await closeVisit(visitId);
      return { ok: false, error: 'Customer not found.' };
    }
    const segment = row.segment as Segment;
    await activateVisit(row.id as string, visitId, brand, segment);
    customer = {
      customerId: row.id as string,
      visitId,
      brand,
      full_name: row.full_name as string,
      business_name: (row.business_name as string | null) ?? null,
      segment,
      gst_health_status: row.gst_health_status as HealthStatus,
    };
  }
  if (!customer) return { ok: false, error: 'Select a customer for the quotation.' };

  let draftId = (await findOpenDraft(supabase, customer.customerId))?.id ?? null;
  const { data: lines } = draftId ? await supabase.from('order_items').select('product_id, variant_id').eq('order_id', draftId) : { data: [] };
  const onDraft = (lines ?? []) as { product_id: string | null; variant_id: string | null }[];

  const asCustomer = { ...viewer, customer };
  let added = 0;
  let already = 0;
  let skipped = 0;
  let outOfStock = 0;
  let reason: string | null = null;
  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const r0 = resolved[idx];
    if (r0.state === 'gone') {
      skipped++;
      continue;
    }
    // No colour picked: any colour of this product already on the draft counts.
    if (r0.picked ? onDraft.some((l) => l.variant_id === r0.variantId) : onDraft.some((l) => l.product_id === item.productId)) {
      already++;
      continue;
    }
    try {
      const r = await addItemToDraft(asCustomer, { product_id: item.productId, variant_id: r0.variantId, qty: item.qty, discount_type: null, discount_value: 0 });
      draftId = r.orderId;
      added++;
      if (r0.oos) outOfStock++;
    } catch (e) {
      if (!(e instanceof OrderError) || e.status >= 500) throw e;
      reason ??= e.message; // discontinued, no price yet, no DP rights
      skipped++;
    }
  }
  revalidatePath('/', 'layout');
  if (!draftId || (!added && !already)) return { ok: false, error: reason ?? 'None of those products can be ordered today.' };
  return { ok: true, data: { redirect: `/orders/${draftId}`, added, already, skipped, outOfStock } };
}

/**
 * "Update to Latest Prices" on a draft or quotation. Only the order id comes from the client: the server reads today's
 * catalogue, recomputes the lines and totals, and never touches an earlier PI. `orderId` in the answer is the document that
 * now holds the new prices (a quotation gets a revision).
 */
export async function repriceDraftOrderAction(orderId: unknown): Promise<ActionResult<{ orderId: string; updated: number; unavailable: number }>> {
  const auth = await authorizePermission('create_orders');
  if (!auth.ok) return auth;
  const parsed = uuid.safeParse(orderId);
  if (!parsed.success) return { ok: false, error: 'This quotation could not be found. Refresh the page and try again.' };
  try {
    const res = await repriceDraftOrder(auth.profile, parsed.data);
    revalidatePath(`/orders/${parsed.data}`);
    revalidatePath(`/orders/${res.orderId}`);
    revalidatePath('/orders');
    revalidatePath('/', 'layout');
    return { ok: true, data: res };
  } catch (e) {
    revalidatePath(`/orders/${parsed.data}`);
    return { ok: false, error: e instanceof OrderError ? e.message : 'Unable to update the prices. Please try again.' };
  }
}
