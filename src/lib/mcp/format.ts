import { formatBrandLabel } from '@/lib/catalogue-shared';
import { COMPLAINT_STAGES, dutyName, nowWith, type ComplaintStatus } from '@/lib/complaints/shared';
import { OUT_OF_STOCK, specPriceProblem } from '@/lib/specs';
import { assertSafePayload, scrubOrNull, scrubText } from '@/lib/mcp/scrub';

/*
 * From what the 066 functions return to what an assistant reads. Every field is named here one by one: something new in the database
 * answer never travels on by itself, and `photo` (a Storage path) stays on the server.
 */
export type DbVariant = { color_name: string; variant_sku: string; is_active: boolean; is_main: boolean; out: boolean; photo: string | null };
export type DbProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: string;
  categories: string[] | null;
  is_active: boolean;
  visual_tags: string | null;
  availability: string | null;
  specs: Record<string, unknown> | null;
  variants: DbVariant[] | null;
  words_matched?: number;
};

export const NOT_RECORDED = 'Not recorded';
const SPEC_NAMES = ['dimensions', 'seat_height', 'material', 'legs', 'finish', 'moq', 'packing'] as const;

function safeSpecs(specs: DbProduct['specs']): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of SPEC_NAMES) {
    const value = specs?.[name];
    if (typeof value === 'string' && value.trim() && !specPriceProblem(name, value)) out[name] = scrubText(value);
  }
  return out;
}

const colour = (p: DbProduct, v: DbVariant) => ({
  color_name: scrubText(v.color_name),
  variant_sku: v.variant_sku,
  availability: v.out || p.availability === OUT_OF_STOCK ? OUT_OF_STOCK : (p.availability ?? NOT_RECORDED),
  is_active: v.is_active,
});

/** `allColours` = the colours switched off in the catalogue too. */
export function formatProduct(p: DbProduct, opts: { allColours?: boolean } = {}) {
  const variants = p.variants ?? [];
  return assertSafePayload({
    product_id: p.id,
    sku_code: p.sku_code,
    name: scrubText(p.name),
    brand: p.brand,
    brand_name: formatBrandLabel(p.brand),
    categories: (p.categories ?? []).map(scrubText),
    availability: p.availability ?? NOT_RECORDED,
    is_active: p.is_active,
    specs: safeSpecs(p.specs),
    visual_tags: scrubOrNull(p.visual_tags),
    colours: variants.filter((v) => opts.allColours || v.is_active).map((v) => colour(p, v)),
    has_photo: heroPhoto(p) !== null,
  });
}

/** The main colour's first photo, else the first live colour with one, else any. A Storage path: never put it in a reply. */
export function heroPhoto(p: DbProduct): string | null {
  const shown = (p.variants ?? []).filter((v) => v.photo);
  return (shown.find((v) => v.is_main && v.is_active) ?? shown.find((v) => v.is_active) ?? shown[0])?.photo ?? null;
}

/** "[1] Alexa chair · GN-CAF-ALEXA · General · Ready stock · Colours: Black, Teak (Out of stock)" */
export function visualCaption(index: number, p: DbProduct): string {
  const f = formatProduct(p);
  const colours = f.colours.map((c) => (c.availability === OUT_OF_STOCK && f.availability !== OUT_OF_STOCK ? `${c.color_name} (${OUT_OF_STOCK})` : c.color_name));
  return [
    `[${index}] ${f.name}`,
    f.sku_code,
    f.brand_name,
    f.is_active ? f.availability : `${f.availability}, hidden from the catalogue`,
    `Colours: ${colours.join(', ') || NOT_RECORDED}`,
    ...(f.has_photo ? [] : ['No photo recorded']),
  ].join(' · ');
}

export function formatSearch(data: { total: number; items: DbProduct[] }, page: { limit: number; offset: number; words: number }) {
  const next = page.offset + data.items.length;
  return assertSafePayload({
    total: data.total,
    offset: page.offset,
    next_offset: data.items.length > 0 && next < data.total ? next : null,
    products: data.items.map((p) => ({ ...formatProduct(p), ...(page.words > 0 ? { words_matched: `${p.words_matched ?? 0} of ${page.words}` } : {}) })),
  });
}

type Count = { name: string | null; live: number; hidden: number };
export type DbTaxonomy = { live: number; hidden: number; brands: Count[]; categories: Count[]; colours: { name: string; products: number }[]; availability: { name: string | null; products: number }[] };

export function formatTaxonomy(t: DbTaxonomy) {
  const counted = new Map(t.availability.map((a) => [a.name ?? NOT_RECORDED, a.products]));
  return assertSafePayload({
    products: { live: t.live, hidden: t.hidden },
    brands: t.brands.map((b) => ({ brand: b.name, brand_name: formatBrandLabel(b.name), live: b.live, hidden: b.hidden })),
    categories: t.categories.map((c) => ({ category: scrubText(c.name ?? ''), live: c.live, hidden: c.hidden })),
    colours: t.colours.map((c) => ({ color_name: scrubText(c.name), products: c.products })),
    availability: {
      'Ready stock': counted.get('Ready stock') ?? 0,
      'Limited stock': counted.get('Limited stock') ?? 0,
      'Made to order': counted.get('Made to order') ?? 0,
      [OUT_OF_STOCK]: counted.get(OUT_OF_STOCK) ?? 0,
      [NOT_RECORDED]: counted.get(NOT_RECORDED) ?? 0,
      Hidden: t.hidden,
    },
  });
}

// ---- Owner briefings ------------------------------------------------------------------------------------------------

type TopProduct = { name: string; sku_code: string; brand: string };
const topProduct = (p: TopProduct) => ({ name: scrubText(p.name), sku_code: p.sku_code, brand_name: formatBrandLabel(p.brand) });

export type DbSales = {
  visits: { total: number; showroom: number; expo: number; phone: number; field: number };
  quotations: number;
  top_products: (TopProduct & { pieces: number; quotations: number })[];
  active_staff: number;
  team: { name: string; visits: number; quotations: number }[];
};

export function formatSales(d: DbSales, period: { period: string; from: string; to: string }) {
  return assertSafePayload({
    ...period,
    customers_attended: { total: d.visits.total, showroom: d.visits.showroom, expo: d.visits.expo, phone: d.visits.phone, field: d.visits.field },
    quotations: d.quotations,
    top_quoted_products: d.top_products.map((p) => ({ ...topProduct(p), pieces: Number(p.pieces), quotations: p.quotations })),
    staff_active: d.active_staff,
    staff: d.team.map((s) => ({ name: scrubText(s.name), customers_attended: s.visits, quotations: s.quotations })),
  });
}

export const PENDING_FIELDS = [
  'products_to_approve', 'product_changes_to_approve', 'products_waiting_for_pricing', 'new_products_waiting_for_photos', 'new_staff_to_verify',
  'dealers_to_approve', 'dealer_team_logins_to_approve', 'dealer_seat_requests', 'complaints_awaiting_decision', 'complaints_without_salesperson',
  'staff_without_id_photo', 'dealers_without_logo',
] as const;
export type DbPending = Record<(typeof PENDING_FIELDS)[number], number> & { live_products_missing: { colour_photos: number; moq: number; packing: number; availability: number } };

export function formatPending(d: DbPending) {
  const { colour_photos, moq, packing, availability } = d.live_products_missing;
  const counts = Object.fromEntries(PENDING_FIELDS.map((k) => [k, Number(d[k] ?? 0)])) as Record<(typeof PENDING_FIELDS)[number], number>;
  return assertSafePayload({ ...counts, live_products_missing: { colour_photos, moq, packing, availability } });
}

export type DbComplaints = {
  open: number;
  high_priority: number;
  by_status: Record<string, number>;
  tickets: { ticket_no: string; firm: string | null; product: string | null; status: ComplaintStatus; priority: string; age_days: number; open_with: string[] }[];
};
const stageOf = (status: string) => COMPLAINT_STAGES.find((s) => (s.statuses as readonly string[]).includes(status))?.label ?? status;

export function formatComplaints(d: DbComplaints) {
  const stages: Record<string, number> = {};
  for (const s of COMPLAINT_STAGES) if (s.key !== 'closure') stages[s.label] = s.statuses.reduce((n, status) => n + (d.by_status[status] ?? 0), 0);
  return assertSafePayload({
    open: d.open,
    high_priority: d.high_priority,
    by_stage: stages,
    tickets_listed: d.tickets.length,
    tickets: d.tickets.map((t) => ({
      ticket_no: t.ticket_no,
      firm: scrubOrNull(t.firm),
      product: scrubOrNull(t.product),
      stage: stageOf(t.status),
      high_priority: t.priority === 'HIGH',
      age_days: t.age_days,
      open_with: t.open_with.map(dutyName).join(', ') || nowWith({ status: t.status, tasks: [] }),
    })),
  });
}

export type DbDemand = { saves: number; products: number; dealers: number; top_products: (TopProduct & { is_active: boolean; availability: string | null; saves: number })[] };

export function formatDemand(d: DbDemand) {
  return assertSafePayload({
    saves: d.saves,
    products_saved: d.products,
    dealers_saving: d.dealers,
    top_products: d.top_products.map((p) => ({ ...topProduct(p), availability: p.availability ?? NOT_RECORDED, is_active: p.is_active, dealers_who_saved_it: p.saves })),
  });
}
