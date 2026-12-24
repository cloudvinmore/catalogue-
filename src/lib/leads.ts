import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { signPrivatePaths } from '@/lib/products';
import { listSalesExecutives } from '@/lib/customers';
import type { HealthStatus, Segment } from '@/lib/customer-shared';

export type LeadRow = {
  id: string;
  name: string;
  mobile: string;
  whatsapp: string;
  business: string;
  segment: Segment;
  visitCount: number;
  lastVisited: string;
  gstin: string;
  health: HealthStatus;
  salesman: string;
  billing: string;
  shipping: string;
  hasCard: boolean;
  cardThumb: string | null;
  categories: string[];
  products: string[];
  latestDoc: string;
  events: string[];
  profileComplete: boolean;
};

export type LeadFilters = { from?: string; to?: string; tag?: string; segment?: string; health?: string; salesman?: string };

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SEGMENTS = ['B2B_REGISTERED', 'B2B_UNREGISTERED', 'RETAIL', 'ARCHITECT_DESIGNER'];
const HEALTHS = ['HEALTHY', 'CAUTION', 'HIGH_RISK', 'NOT_CHECKED'];
const chunk = <T,>(arr: T[], n: number) => Array.from({ length: Math.ceil(arr.length / n) }, (_, i) => arr.slice(i * n, i * n + n));

/** Customers with at least one expo visit. Admin only (the page enforces it, and RLS lets only sales/admin read customers anyway). Up to 1,000 customers per query. */
export async function listLeads(f: LeadFilters): Promise<{ rows: LeadRow[]; tags: string[]; salesmen: { id: string; full_name: string }[]; truncated: boolean }> {
  const supabase = await createClient();
  const from = f.from && DATE.test(f.from) ? f.from : undefined;
  const to = f.to && DATE.test(f.to) ? f.to : undefined;
  const tag = f.tag?.trim().slice(0, 40) || undefined;

  let q = supabase
    .from('customers')
    .select(
      `id, full_name, mobile_number, whatsapp_number, business_name, segment, gstin, gst_health_status, visit_count, last_visited_at,
       billing_address, shipping_address, card_front_url, card_back_url, assigned_salesman_id, profile_complete,
       salesman:profiles!assigned_salesman_id(full_name),
       customer_visits!inner(visited_at, event_tag, channel, interested_categories, interested_product_ids)`,
    )
    // Only people met at an expo: a showroom, phone or site visit does not make an expo lead.
    .eq('customer_visits.channel', 'EXPO')
    .order('last_visited_at', { ascending: false })
    .limit(1001);
  if (from) q = q.gte('customer_visits.visited_at', `${from}T00:00:00+05:30`);
  if (to) q = q.lte('customer_visits.visited_at', `${to}T23:59:59.999+05:30`);
  if (tag) q = q.eq('customer_visits.event_tag', tag);
  if (f.segment && SEGMENTS.includes(f.segment)) q = q.eq('segment', f.segment as Segment);
  if (f.health && HEALTHS.includes(f.health)) q = q.eq('gst_health_status', f.health as HealthStatus);
  if (f.salesman && /^[0-9a-f-]{36}$/i.test(f.salesman)) q = q.eq('assigned_salesman_id', f.salesman);

  const [{ data, error }, { data: tagRows }, people] = await Promise.all([
    q,
    supabase.from('customer_visits').select('event_tag').eq('channel', 'EXPO').limit(5000),
    listSalesExecutives(),
  ]);
  if (error) throw new Error(error.message);
  const customers = (data ?? []) as unknown as Record<string, any>[]; // eslint-disable-line @typescript-eslint/no-explicit-any
  const truncated = customers.length > 1000;
  const page = customers.slice(0, 1000);

  const productIds = [...new Set(page.flatMap((c) => (c.customer_visits ?? []).flatMap((v: { interested_product_ids?: string[] }) => v.interested_product_ids ?? [])))];
  const names = new Map<string, string>();
  for (const part of chunk(productIds, 100)) {
    const { data: ps } = await supabase.from('products_public').select('id, name').in('id', part);
    for (const p of ps ?? []) names.set(p.id, p.name as string);
  }

  const latestDoc = new Map<string, string>();
  for (const part of chunk(page.map((c) => c.id as string), 100)) {
    const { data: docs } = await supabase.from('orders_quotes').select('customer_id, doc_type, doc_number, status, created_at').in('customer_id', part).order('created_at', { ascending: false });
    for (const d of docs ?? []) if (!latestDoc.has(d.customer_id)) latestDoc.set(d.customer_id, `${d.doc_number ?? `${String(d.doc_type).toLowerCase()} draft`}: ${String(d.status).replaceAll('_', ' ').toLowerCase()}`);
  }

  const cardPaths = page.map((c) => c.card_front_url as string | null).filter((p): p is string => !!p);
  const cardUrls = await signPrivatePaths('visiting-cards', cardPaths, 60 * 60);

  const rows: LeadRow[] = page.map((c) => {
    const visits = (c.customer_visits ?? []) as { visited_at: string; event_tag: string; interested_categories?: string[]; interested_product_ids?: string[] }[];
    const cats = [...new Set(visits.flatMap((v) => v.interested_categories ?? []))];
    const prods = [...new Set(visits.flatMap((v) => v.interested_product_ids ?? []))].map((id) => names.get(id) ?? 'Product');
    return {
      id: c.id,
      name: c.full_name,
      mobile: c.mobile_number,
      whatsapp: c.whatsapp_number ?? c.mobile_number,
      business: c.business_name ?? '',
      segment: c.segment,
      // Expo visits only (inside the chosen days), not the customer's whole history.
      visitCount: visits.length,
      lastVisited: visits.map((v) => v.visited_at).sort().at(-1) ?? c.last_visited_at,
      gstin: c.gstin ?? '',
      health: c.gst_health_status,
      salesman: c.salesman?.full_name ?? '',
      billing: c.billing_address ?? '',
      shipping: c.shipping_address ?? '',
      hasCard: !!(c.card_front_url || c.card_back_url),
      cardThumb: c.card_front_url ? (cardUrls[c.card_front_url] ?? null) : null,
      categories: cats,
      products: prods,
      latestDoc: latestDoc.get(c.id) ?? '',
      events: [...new Set(visits.map((v) => v.event_tag))],
      profileComplete: c.profile_complete !== false,
    };
  });

  rows.sort((a, b) => Date.parse(b.lastVisited) - Date.parse(a.lastVisited));

  return {
    rows,
    tags: [...new Set((tagRows ?? []).map((r) => r.event_tag as string))].sort(),
    salesmen: people,
    truncated,
  };
}
