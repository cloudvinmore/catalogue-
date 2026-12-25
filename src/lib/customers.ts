import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { effectivePermissions, ownSalesScope } from '@/lib/auth/permissions';
import { getSessionProfile } from '@/lib/auth/session';
import { getVisitLocks } from '@/lib/visit-lock';
import { sanitizeSearch, signPrivatePaths } from '@/lib/products';
import { normalizePhone } from '@/lib/validation/employee';
import { gstinCompact, mobileDigits } from '@/lib/search-normalize';
import { townOf } from '@/lib/town';
import { GSTIN_RE } from '@/lib/gst/types';
import type { BrandView } from '@/lib/catalogue-shared';
import { isGstMissing, TYPE_SEGMENTS, type CallerOrder, type CallerSummary, type CustomerMatch, type CustomerSearchRow, type CustomerType, type HealthStatus, type Segment, type SessionBrand, type VisitChannel } from '@/lib/customer-shared';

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

export type CustomerIdentity = {
  id: string;
  full_name: string;
  business_name: string | null;
  mobile_number: string;
  segment: Segment;
  default_brand: BrandView;
  profile_complete: boolean;
  gst_status: HealthStatus;
};

/**
 * Who holds this exact mobile or GSTIN, across every salesperson (048): identity only, through the database function, since
 * RLS shows a salesperson their own customers alone. Null = the function could not be asked.
 */
export async function lookupCustomerIdentities(input: { mobile?: string; gstin?: string }): Promise<CustomerIdentity[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('lookup_customer_by_mobile_or_gstin', { p_mobile: input.mobile ?? null, p_gstin: input.gstin ?? null });
  if (error) {
    console.error('[customers] exact lookup', error.message);
    return null;
  }
  return (data ?? []) as CustomerIdentity[];
}

/**
 * Returning-visitor lookup in strict priority order: GSTIN first (partners/staff of one dealership visit on different
 * days), then the 10-digit mobile. A customer this person may read comes with their history; anyone else's comes as
 * identity only (`own: false`).
 */
export async function findReturningCustomer(input: { gstin?: string; mobile?: string }): Promise<CustomerMatch | null> {
  const gstin = (input.gstin ?? '').trim().toUpperCase();
  const mobile = normalizePhone((input.mobile ?? '').trim());
  const byGstin = GSTIN_RE.test(gstin);
  const byMobile = /^[6-9][0-9]{9}$/.test(mobile);
  if (!byGstin && !byMobile) return null;

  let matchedBy: 'gstin' | 'mobile' = 'gstin';
  let found = byGstin ? await lookupCustomerIdentities({ gstin }) : [];
  if (!found?.length && byMobile) {
    matchedBy = 'mobile';
    found = await lookupCustomerIdentities({ mobile });
  }
  if (!found?.length) return null;

  const supabase = await createClient();
  const { data: row } = await supabase
    .from('customers')
    .select(MATCH_COLS)
    .in('id', found.map((f) => f.id))
    .order('last_visited_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!row) {
    const other = found[0];
    const locks = await getVisitLocks([other.id]);
    return {
      id: other.id,
      own: false,
      lock: locks.get(other.id) ?? null,
      matchedBy,
      full_name: other.full_name,
      business_name: other.business_name,
      mobile_number: other.mobile_number,
      gstin: matchedBy === 'gstin' ? gstin : null,
      segment: other.segment,
      gst_health_status: other.gst_status,
      visit_count: 0,
      last_visited_at: '',
      default_brand_view: other.default_brand,
      interested_categories: [],
      interested_products: [],
      draft_count: 0,
      openDraftId: null,
    };
  }

  const id = row.id as string;
  const [h, drafts, locks] = await Promise.all([history(supabase, id), openDraftIds([id]), getVisitLocks([id])]);
  return {
    id,
    own: true,
    lock: locks.get(id) ?? null,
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
    openDraftId: drafts.get(id) ?? null,
  };
}

/** Each customer's most recent open draft. Orders are RLS-protected, so people without them get none. */
export async function openDraftIds(customerIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!customerIds.length) return out;
  const supabase = await createClient();
  const scope = ownSalesScope(await getSessionProfile());
  let query = supabase.from('orders_quotes').select('id, customer_id').in('customer_id', customerIds).eq('status', 'DRAFT');
  if (scope) query = query.eq('created_by', scope);
  const { data } = await query.order('updated_at', { ascending: false });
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
    .is('ended_at', null)
    .gte('visited_at', new Date(Date.now() - 12 * 60 * 60_000).toISOString())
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
  default_brand_view: SessionBrand;
};

export type CustomerFilters = { q?: string; type?: CustomerType; /** Last visit on or after / before (ISO instants). */ since?: string; until?: string; incomplete?: boolean; /** Added on or after (ISO instant). */ addedSince?: string; complete?: boolean; /** GST number on record or not. */ gst?: 'added' | 'missing'; /** Looked for in the billing address. */ town?: string; sort?: CustomerSort };

export const CUSTOMER_SORTS = { newest: 'Newest first', added: 'Recently added', name: 'Contact name A to Z' } as const;
export type CustomerSort = keyof typeof CUSTOMER_SORTS;

/**
 * A salesperson's dates are their own (048): `last_visited_at` moves when a colleague attends the customer, so a dated view
 * is the customers they attended in it, plus those created by or assigned to them in it. Null = filter as usual.
 */
const cachedOwnIdsInWindow = cache(async (since: string, until: string): Promise<string[] | null> => {
  const [supabase, profile] = await Promise.all([createClient(), getSessionProfile()]);
  const scope = ownSalesScope(profile);
  if (!scope) return null;
  let visits = supabase.from('customer_visits').select('customer_id').eq('handled_by', scope);
  let created = supabase.from('customers').select('id').or(`created_by.eq.${scope},assigned_salesman_id.eq.${scope}`);
  if (since) {
    visits = visits.gte('visited_at', since);
    created = created.gte('created_at', since);
  }
  if (until) {
    visits = visits.lt('visited_at', until);
    created = created.lt('created_at', until);
  }
  const [v, c] = await Promise.all([visits.order('visited_at', { ascending: false }).limit(1000), created.order('created_at', { ascending: false }).limit(MAX_WINDOW_IDS)]);
  if (v.error) throw new Error(v.error.message);
  if (c.error) throw new Error(c.error.message);
  const ids = new Set<string>([...(v.data ?? []).map((r) => r.customer_id as string), ...(c.data ?? []).map((r) => r.id as string)]);
  return [...ids].slice(0, MAX_WINDOW_IDS); // the ids travel in the request URL
});

async function ownIdsInWindow(_supabase: Supabase, opts: CustomerFilters): Promise<string[] | null> {
  if (!opts.since && !opts.until) return null;
  return cachedOwnIdsInWindow(opts.since ?? '', opts.until ?? '');
}

const MAX_WINDOW_IDS = 400;

/** One query builder for the list, its rows and the count, so a filter pill's number always matches what tapping it shows. */
function customerQuery(supabase: Supabase, columns: string, opts: CustomerFilters, windowIds: string[] | null, head?: { count: 'exact'; head: true }) {
  let query = supabase.from('customers').select(columns, head);
  const term = sanitizeSearch(opts.q);
  if (term) {
    // "+91 98470 12345" / "098470-12345" -> the 10 stored digits; a GSTIN typed with spaces or in lower case is compacted.
    const digits = mobileDigits(term) ?? term.replace(/\D/g, '');
    const gstin = gstinCompact(term) ?? term;
    const parts = [`full_name.ilike.%${term}%`, `business_name.ilike.%${term}%`, `gstin.ilike.%${gstin}%`];
    if (digits.length >= 3) parts.push(`mobile_number.ilike.%${digits}%`);
    query = query.or(parts.join(','));
  }
  if (opts.type) query = query.in('segment', TYPE_SEGMENTS[opts.type]);
  if (windowIds) {
    query = query.in('id', windowIds);
  } else {
    if (opts.since) query = query.gte('last_visited_at', opts.since);
    if (opts.until) query = query.lt('last_visited_at', opts.until);
  }
  // One rule for "details to add", shared with the card's badge: an unfinished quick entry, or a GST-registered dealer without a GSTIN.
  if (opts.incomplete) query = query.or('profile_complete.eq.false,and(segment.eq.B2B_REGISTERED,gstin.is.null)');
  else if (opts.complete) query = query.eq('profile_complete', true).or('segment.neq.B2B_REGISTERED,gstin.not.is.null');
  if (opts.addedSince) query = query.gte('created_at', opts.addedSince);
  if (opts.gst === 'added') query = query.not('gstin', 'is', null);
  // a retail buyer has none to give, so nothing of theirs is missing
  else if (opts.gst === 'missing') query = query.is('gstin', null).neq('segment', 'RETAIL');
  const town = sanitizeSearch(opts.town);
  if (town) query = query.ilike('billing_address', `%${town}%`);
  return query;
}

export async function listCustomers(opts: CustomerFilters & { limit: number }): Promise<{ rows: CustomerListItem[]; hasMore: boolean }> {
  const supabase = await createClient();
  const { data, error } = await customerQuery(supabase, 'id, full_name, business_name, mobile_number, gstin, segment, gst_health_status, visit_count, last_visited_at, default_brand_view', opts, await ownIdsInWindow(supabase, opts))
    .order('last_visited_at', { ascending: false })
    .limit(opts.limit + 1);
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as unknown as CustomerListItem[];
  return { rows: rows.slice(0, opts.limit), hasMore: rows.length > opts.limit };
}

/** The latest customers (or a name search) with what a person needs to act on each: their open draft and who holds them now. */
export async function customerSearchRows(opts: { q?: string; limit: number }): Promise<CustomerSearchRow[]> {
  const { rows } = await listCustomers(opts);
  const ids = rows.map((r) => r.id);
  const [callers, locks] = await Promise.all([callerSummaries(ids), getVisitLocks(ids)]);
  return rows.map((r) => ({
    id: r.id,
    name: r.full_name,
    business: r.business_name,
    mobile: r.mobile_number,
    segment: r.segment,
    last_visited_at: r.last_visited_at,
    brand: r.default_brand_view,
    visit_count: r.visit_count,
    caller: callers.get(r.id) ?? null,
    lock: locks.get(r.id) ?? null,
  }));
}

export type CustomerRow = {
  id: string;
  full_name: string;
  business_name: string | null;
  mobile_number: string;
  whatsapp_number: string | null;
  /** Read from the end of the billing address, which itself stays on the server. */
  town: string | null;
  segment: Segment;
  /** A dealer registered for GST whose number is not on record. */
  gstMissing: boolean;
  /** Who looks after them, for the owner and managers. */
  salesperson: string | null;
  profile_complete: boolean;
  visit_count: number;
  last_visited_at: string;
  /** Their most recent visit only. */
  visits: { visited_at: string; channel: VisitChannel; brand_presented: BrandView | null }[];
};

/** The Customers page rows: newest activity first, each with its latest visit. No GSTIN and no GST health: neither is shown there. */
export async function listCustomerRows(opts: CustomerFilters & { limit: number }): Promise<{ rows: CustomerRow[]; hasMore: boolean }> {
  const supabase = await createClient();
  const columns = 'id, full_name, business_name, mobile_number, whatsapp_number, billing_address, gstin, segment, profile_complete, visit_count, last_visited_at, visits:customer_visits(visited_at, channel, brand_presented), salesman:profiles!assigned_salesman_id(full_name)';
  const base = customerQuery(supabase, columns, opts, await ownIdsInWindow(supabase, opts));
  const sorted = opts.sort === 'name' ? base.order('full_name', { ascending: true }) : base.order(opts.sort === 'added' ? 'created_at' : 'last_visited_at', { ascending: false });
  const { data, error } = await sorted
    .order('visited_at', { referencedTable: 'visits', ascending: false })
    .limit(1, { referencedTable: 'visits' })
    .limit(opts.limit + 1);
  if (error) throw new Error(error.message);
  const rows = ((data ?? []) as unknown as (Omit<CustomerRow, 'town' | 'gstMissing' | 'salesperson'> & { billing_address: string | null; gstin: string | null; salesman: { full_name: string } | null })[]).map(
    ({ billing_address, gstin, salesman, ...r }) => ({ ...r, town: townOf(billing_address), gstMissing: isGstMissing(r.segment, gstin), salesperson: salesman?.full_name ?? null }),
  );
  return { rows: rows.slice(0, opts.limit), hasMore: rows.length > opts.limit };
}

export async function countCustomers(opts: CustomerFilters): Promise<number> {
  const supabase = await createClient();
  const { count, error } = await customerQuery(supabase, 'id', opts, await ownIdsInWindow(supabase, opts), { count: 'exact', head: true });
  if (error) throw new Error(error.message);
  return count ?? 0;
}

/** Single-pass Customers pill counts via `062` RPC (RLS + 048 own-scope preserved), falling back to 3 head queries pre-`062`. */
export async function countCustomerPills(weekFrom: string): Promise<{ total: number; newThisWeek: number; incomplete: number }> {
  const supabase = await createClient();
  const rpcRes = await supabase.rpc('customer_pill_counts', { p_week_from: weekFrom });
  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    // The function counts unfinished quick entries only, so "details to add" is counted by the list's own rule.
    const r = rpcRes.data as { total?: number | string; newThisWeek?: number | string };
    return { total: Number(r.total ?? 0), newThisWeek: Number(r.newThisWeek ?? 0), incomplete: await countCustomers({ incomplete: true }) };
  }
  const [total, newThisWeek, incomplete] = await Promise.all([
    countCustomers({}),
    countCustomers({ addedSince: weekFrom }),
    countCustomers({ incomplete: true }),
  ]);
  return { total, newThisWeek, incomplete };
}

export type VisitRow = {
  id: string;
  notes: string | null;
  visited_at: string;
  event_tag: string;
  brand_presented: BrandView | null;
  channel: VisitChannel;
  interested_categories: string[];
  products: { id: string; name: string }[];
  handled_by_name: string | null;
};

/** What Home's customer bar needs beyond the session: one column, not the whole customer page. */
export async function getCustomerBarFacts(id: string): Promise<{ visitCount: number }> {
  const supabase = await createClient();
  const { data } = await supabase.from('customers').select('visit_count').eq('id', id).maybeSingle();
  return { visitCount: data?.visit_count ?? 1 };
}

export async function getCustomerDetail(id: string) {
  const supabase = await createClient();
  const { data: c } = await supabase
    .from('customers')
    .select('*, salesman:profiles!assigned_salesman_id(full_name, employee_code)')
    .eq('id', id)
    .maybeSingle();
  if (!c) return null;

  // RLS already scopes both; a salesperson's reads say so as well (048).
  const scope = ownSalesScope(await getSessionProfile());
  let visitQuery = supabase.from('customer_visits').select('id, visited_at, event_tag, brand_presented, channel, visit_notes, interested_categories, interested_product_ids, handler:profiles!handled_by(full_name)').eq('customer_id', id);
  let orderQuery = supabase.from('orders_quotes').select('id, doc_type, doc_number, status, grand_total, created_at, updated_at, items:order_items(product_id, variant_id, requested_qty, promo_reserved_qty)').eq('customer_id', id);
  if (scope) {
    visitQuery = visitQuery.eq('handled_by', scope);
    orderQuery = orderQuery.eq('created_by', scope);
  }
  const [{ data: visits }, orderRes] = await Promise.all([
    visitQuery.order('visited_at', { ascending: false }).limit(50),
    orderQuery.order('updated_at', { ascending: false }).limit(20),
  ]);
  let drafts = orderRes.data as unknown[] | null;
  if (orderRes.error && (orderRes.error.code === '42703' || orderRes.error.code === 'PGRST204')) {
    let fallbackQuery = supabase.from('orders_quotes').select('id, doc_type, doc_number, status, grand_total, created_at, updated_at, items:order_items(product_id, variant_id)').eq('customer_id', id);
    if (scope) fallbackQuery = fallbackQuery.eq('created_by', scope);
    const fb = await fallbackQuery.order('updated_at', { ascending: false }).limit(20);
    drafts = fb.data as unknown[] | null;
  }

  const productIds = [...new Set((visits ?? []).flatMap((v) => v.interested_product_ids ?? []))];
  const { data: products } = productIds.length ? await supabase.from('products_public').select('id, name').in('id', productIds.slice(0, 200)) : { data: [] };
  const nameOf = new Map((products ?? []).map((p) => [p.id, p.name as string]));

  const cardPaths = [c.card_front_url, c.card_back_url].filter((p): p is string => !!p);
  const cardUrls = await signPrivatePaths('visiting-cards', cardPaths, 15 * 60); // per-user short-lived URLs, never the shared cache

  const visitRows: VisitRow[] = (visits ?? []).map((v) => ({
    id: v.id,
    notes: (v.visit_notes as string | null)?.trim() || null,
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
    drafts: (drafts ?? []) as unknown as {
      id: string;
      doc_type: string;
      doc_number: string | null;
      status: string;
      grand_total: number | null;
      created_at: string;
      updated_at: string;
      items: { product_id: string | null; variant_id: string | null; requested_qty?: number; promo_reserved_qty?: number }[];
    }[],
    cardFront: c.card_front_url ? (cardUrls[c.card_front_url] ?? null) : null,
    cardBack: c.card_back_url ? (cardUrls[c.card_back_url] ?? null) : null,
  };
}

/**
 * Who a customer can be assigned to: active sales staff and managers who hold `manage_customers`.
 * The database list (034) already checks managers but returns every sales person, switched off or not. The switches are private
 * columns, so the server reads them (service role) only to filter that list; nothing but ids and names leaves.
 */
export async function listSalesExecutives(): Promise<{ id: string; full_name: string }[]> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('list_sales_executives');
  const people = ((data ?? []) as { id: string; full_name: string }[]).map((p) => ({ id: p.id, full_name: p.full_name }));
  if (!people.length) return people;

  const { data: rows, error } = await createAdminClient()
    .from('profiles')
    .select('id, role, department, permissions')
    .in('id', people.map((p) => p.id));
  if (error) {
    console.error('[customers] salesperson rights', error.message);
    return people; // the database's own list rather than an empty dropdown
  }
  const allowed = new Set((rows ?? []).filter((r) => effectivePermissions(r.role, r.department, r.permissions).manage_customers).map((r) => r.id as string));
  return people.filter((p) => allowed.has(p.id));
}
