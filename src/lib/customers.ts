import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { sanitizeSearch, signPrivatePaths } from '@/lib/products';
import { normalizePhone } from '@/lib/validation/employee';
import { gstinCompact, mobileDigits } from '@/lib/search-normalize';
import { GSTIN_RE } from '@/lib/gst/types';
import type { BrandView } from '@/lib/catalogue-shared';
import type { CallerOrder, CallerSummary, CustomerMatch, HealthStatus, Segment, VisitChannel } from '@/lib/customer-shared';

type Supabase = Awaited<ReturnType<typeof createClient>>;

const MATCH_COLS = 'id, full_name, business_name, mobile_number, gstin, segment, gst_health_status, visit_count, last_visited_at, default_brand_view';

/** What this customer was interested in across recent visits, plus how many drafts/PIs exist. Sales/admin only (RLS). */
async function history(supabase: Supabase, customerId: string) {
  const [{ data: visits }, { count }] = await Promise.all([
    supabase.from('customer_visits').select('interested_categories, interested_product_ids').eq('customer_id', customerId).order('visited_at', { ascending: false }).limit(20),
    supabase.from('orders_quotes').select('id', { count: 'exact', head: true }).eq('customer_id', customerId),
  ]);
  const categories = new Map<string, number>();
  const productIds: string[] = [];
  for (const v of visits ?? []) {
    for (const c of v.interested_categories ?? []) categories.set(c, (categories.get(c) ?? 0) + 1);
    for (const id of v.interested_product_ids ?? []) if (!productIds.includes(id)) productIds.push(id);
  }
  const top = [...categories.entries()].sort((a, b) => b[1] - a[1]).map(([c]) => c).slice(0, 6);
  const ids = productIds.slice(0, 6);
  // product names come from the price-free view on purpose
  const { data: names } = ids.length ? await supabase.from('products_public').select('id, name').in('id', ids) : { data: [] };
  return { categories: top, products: (names ?? []) as { id: string; name: string }[], drafts: count ?? 0 };
}

/**
 * Returning-visitor lookup in strict priority order: GSTIN first (partners/staff of one dealership visit on different
 * days), then the 10-digit mobile. Runs as the caller, so RLS keeps it sales/admin only.
 */
export async function findReturningCustomer(input: { gstin?: string; mobile?: string }): Promise<CustomerMatch | null> {
  const supabase = await createClient();
  const gstin = (input.gstin ?? '').trim().toUpperCase();
  const mobile = normalizePhone((input.mobile ?? '').trim());

  let row: Record<string, unknown> | null = null;
  let matchedBy: 'gstin' | 'mobile' = 'gstin';
  if (GSTIN_RE.test(gstin)) {
    const { data } = await supabase.from('customers').select(MATCH_COLS).eq('gstin', gstin).maybeSingle();
    row = data;
  }
  if (!row && /^[6-9][0-9]{9}$/.test(mobile)) {
    const { data } = await supabase.from('customers').select(MATCH_COLS).eq('mobile_number', mobile).order('last_visited_at', { ascending: false }).limit(1).maybeSingle();
    row = data;
    matchedBy = 'mobile';
  }
  if (!row) return null;

  const [h, drafts] = await Promise.all([history(supabase, row.id as string), openDraftIds([row.id as string])]);
  return {
    id: row.id as string,
    matchedBy,
    full_name: row.full_name as string,
    business_name: (row.business_name as string | null) ?? null,
    mobile_number: row.mobile_number as string,
    gstin: (row.gstin as string | null) ?? null,
    segment: row.segment as Segment,
    gst_health_status: row.gst_health_status as HealthStatus,
    visit_count: Number(row.visit_count),
    last_visited_at: row.last_visited_at as string,
    default_brand_view: row.default_brand_view as BrandView,
    interested_categories: h.categories,
    interested_products: h.products,
    draft_count: h.drafts,
    openDraftId: drafts.get(row.id as string) ?? null,
  };
}

/** Each customer's most recent open draft. Orders are RLS-protected, so people without them get none. */
export async function openDraftIds(customerIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!customerIds.length) return out;
  const supabase = await createClient();
  const { data } = await supabase.from('orders_quotes').select('id, customer_id').in('customer_id', customerIds).eq('status', 'DRAFT').order('updated_at', { ascending: false });
  for (const d of (data ?? []) as { id: string; customer_id: string }[]) if (!out.has(d.customer_id)) out.set(d.customer_id, d.id);
  return out;
}

/**
 * Phone-order card data per customer: the open draft (with its item count) and the last two other documents, newest first.
 * Runs as the caller, so RLS keeps it to order handlers; anyone else simply gets empty summaries. No money is selected.
 */
export async function callerSummaries(customerIds: string[]): Promise<Map<string, CallerSummary>> {
  const out = new Map<string, CallerSummary>();
  for (const id of customerIds) out.set(id, { openDraft: null, recent: [] });
  if (!customerIds.length) return out;
  const supabase = await createClient();
  const { data } = await supabase
    .from('orders_quotes')
    .select('id, customer_id, doc_number, status, created_at, updated_at, items:order_items(id)')
    .in('customer_id', customerIds)
    .neq('status', 'CANCELLED')
    .order('updated_at', { ascending: false })
    .limit(Math.min(80, customerIds.length * 10));
  type Row = { id: string; customer_id: string; doc_number: string | null; status: CallerOrder['status']; created_at: string; items: { id: string }[] | null };
  for (const r of (data ?? []) as unknown as Row[]) {
    const s = out.get(r.customer_id);
    if (!s) continue;
    const item_count = r.items?.length ?? 0;
    if (r.status === 'DRAFT') {
      if (!s.openDraft) s.openDraft = { id: r.id, itemCount: item_count };
    } else if (s.recent.length < 2) {
      s.recent.push({ id: r.id, doc_number: r.doc_number, status: r.status, item_count, created_at: r.created_at });
    }
  }
  return out;
}

export type HandedVisit = { visitId: string; customer: string; from: string; at: string };

/** Visits a colleague handed to this person in the last 12 hours, newest first (the one already on screen is left out). */
export async function listHandedVisits(userId: string, activeVisitId?: string): Promise<HandedVisit[]> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('customer_visits')
    .select('id, handed_over_at, customer:customers(full_name, business_name), giver:profiles!handed_over_from(full_name)')
    .eq('handled_by', userId)
    .gte('handed_over_at', new Date(Date.now() - 12 * 60 * 60_000).toISOString())
    .order('handed_over_at', { ascending: false })
    .limit(5);
  type Row = { id: string; handed_over_at: string; customer: { full_name: string; business_name: string | null } | null; giver: { full_name: string } | null };
  return ((data ?? []) as unknown as Row[])
    .filter((v) => v.id !== activeVisitId && v.customer)
    .map((v) => ({ visitId: v.id, customer: v.customer!.business_name || v.customer!.full_name, from: v.giver?.full_name ?? 'a colleague', at: v.handed_over_at }));
}

export type CustomerListItem = {
  id: string;
  full_name: string;
  business_name: string | null;
  mobile_number: string;
  gstin: string | null;
  segment: Segment;
  gst_health_status: HealthStatus;
  visit_count: number;
  last_visited_at: string;
};

export async function listCustomers(opts: { q?: string; segment?: string; health?: string; incomplete?: boolean; limit: number }): Promise<{ rows: CustomerListItem[]; hasMore: boolean }> {
  const supabase = await createClient();
  let query = supabase
    .from('customers')
    .select('id, full_name, business_name, mobile_number, gstin, segment, gst_health_status, visit_count, last_visited_at')
    .order('last_visited_at', { ascending: false })
    .limit(opts.limit + 1);
  const term = sanitizeSearch(opts.q);
  if (term) {
    // "+91 98470 12345" / "098470-12345" -> the 10 stored digits; a GSTIN typed with spaces or in lower case is compacted.
    const digits = mobileDigits(term) ?? term.replace(/\D/g, '');
    const gstin = gstinCompact(term) ?? term;
    const parts = [`full_name.ilike.%${term}%`, `business_name.ilike.%${term}%`, `gstin.ilike.%${gstin}%`];
    if (digits.length >= 3) parts.push(`mobile_number.ilike.%${digits}%`);
    query = query.or(parts.join(','));
  }
  if (opts.segment && ['B2B_REGISTERED', 'B2B_UNREGISTERED', 'RETAIL', 'ARCHITECT_DESIGNER'].includes(opts.segment)) query = query.eq('segment', opts.segment as Segment);
  if (opts.health && ['HEALTHY', 'CAUTION', 'HIGH_RISK', 'NOT_CHECKED'].includes(opts.health)) query = query.eq('gst_health_status', opts.health as HealthStatus);
  if (opts.incomplete) query = query.eq('profile_complete', false);
  const { data, error } = await query;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as CustomerListItem[];
  return { rows: rows.slice(0, opts.limit), hasMore: rows.length > opts.limit };
}

export type VisitRow = {
  id: string;
  visited_at: string;
  event_tag: string;
  brand_presented: BrandView | null;
  channel: VisitChannel;
  interested_categories: string[];
  products: { id: string; name: string }[];
  handled_by_name: string | null;
};

/** The two facts Home's customer bar needs: one row, not the whole customer page. */
export async function getCustomerBarFacts(id: string): Promise<{ hasGstin: boolean; visitCount: number }> {
  const supabase = await createClient();
  const { data } = await supabase.from('customers').select('gstin, visit_count').eq('id', id).maybeSingle();
  return { hasGstin: Boolean(data?.gstin), visitCount: data?.visit_count ?? 1 };
}

export async function getCustomerDetail(id: string) {
  const supabase = await createClient();
  const { data: c } = await supabase
    .from('customers')
    .select('*, salesman:profiles!assigned_salesman_id(full_name, employee_code)')
    .eq('id', id)
    .maybeSingle();
  if (!c) return null;

  const [{ data: visits }, { data: claims }, { data: drafts }] = await Promise.all([
    supabase.from('customer_visits').select('id, visited_at, event_tag, brand_presented, channel, interested_categories, interested_product_ids, handler:profiles!handled_by(full_name)').eq('customer_id', id).order('visited_at', { ascending: false }).limit(50),
    supabase.from('damage_claims').select('id, claim_type, status, sku_scanned, quantity, order_id, created_at').eq('customer_id', id).order('created_at', { ascending: false }).limit(20),
    supabase.from('orders_quotes').select('id, doc_type, doc_number, status, grand_total, delivered_at, created_at').eq('customer_id', id).order('created_at', { ascending: false }).limit(20),
  ]);

  const claimOrderIds = [...new Set((claims ?? []).map((cl) => cl.order_id as string | null).filter((x): x is string => Boolean(x)))];
  const productIds = [...new Set((visits ?? []).flatMap((v) => v.interested_product_ids ?? []))];
  const [{ data: products }, { data: claimOrders }] = await Promise.all([
    productIds.length ? supabase.from('products_public').select('id, name').in('id', productIds.slice(0, 200)) : Promise.resolve({ data: [] }),
    claimOrderIds.length ? supabase.from('orders_quotes').select('id, doc_number').in('id', claimOrderIds) : Promise.resolve({ data: [] }),
  ]);
  const nameOf = new Map((products ?? []).map((p) => [p.id, p.name as string]));
  const docOf = new Map((claimOrders ?? []).map((o) => [o.id as string, (o.doc_number as string | null) ?? null]));

  const cardPaths = [c.card_front_url, c.card_back_url].filter((p): p is string => !!p);
  const cardUrls = await signPrivatePaths('visiting-cards', cardPaths, 15 * 60); // per-user short-lived URLs, never the shared cache

  const visitRows: VisitRow[] = (visits ?? []).map((v) => ({
    id: v.id,
    visited_at: v.visited_at,
    event_tag: v.event_tag,
    brand_presented: v.brand_presented as BrandView | null,
    channel: v.channel as VisitChannel,
    interested_categories: v.interested_categories ?? [],
    products: (v.interested_product_ids ?? []).map((pid: string) => ({ id: pid, name: nameOf.get(pid) ?? 'Product' })),
    handled_by_name: (v.handler as unknown as { full_name?: string } | null)?.full_name ?? null,
  }));

  return {
    customer: c as typeof c & { salesman: { full_name: string; employee_code: string | null } | null },
    visits: visitRows,
    claims: (claims ?? []).map((cl) => ({
      id: cl.id as string,
      claim_type: cl.claim_type as string,
      status: cl.status as string,
      sku_scanned: (cl.sku_scanned as string | null) ?? null,
      quantity: Math.max(1, Number(cl.quantity ?? 1)),
      order_id: (cl.order_id as string | null) ?? null,
      order_doc_number: cl.order_id ? (docOf.get(cl.order_id as string) ?? null) : null,
      created_at: cl.created_at as string,
    })),
    drafts: (drafts ?? []) as { id: string; doc_type: string; doc_number: string | null; status: string; grand_total: number | null; delivered_at: string | null; created_at: string }[],
    cardFront: c.card_front_url ? (cardUrls[c.card_front_url] ?? null) : null,
    cardBack: c.card_back_url ? (cardUrls[c.card_back_url] ?? null) : null,
  };
}

export async function listSalesExecutives(): Promise<{ id: string; full_name: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.from('profiles').select('id, full_name').eq('role', 'sales_staff').eq('is_active', true).eq('approval_status', 'APPROVED').order('full_name');
  return (data ?? []) as { id: string; full_name: string }[];
}
