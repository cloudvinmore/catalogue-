import { formatBrandLabel } from '@/lib/catalogue-shared';
import { COMPLAINT_STAGES, dutyName, nowWith, type ComplaintStatus } from '@/lib/complaints/shared';
import { OUT_OF_STOCK, specPriceProblem } from '@/lib/specs';
import { assertSafePayload, scrubOrNull, scrubText } from '@/lib/mcp/scrub';

/*
 * From what the 066 and 067 functions return to what an assistant reads. Every field is named here one by one: something new in the database
 * answer never travels on by itself, and `photo` / `photo_2` (Storage paths) stay on the server.
 */
export type DbVariant = { color_name: string; variant_sku: string; is_active: boolean; is_main: boolean; out: boolean; photo: string | null; /** 067: the second photo, and how many there are. */ photo_2?: string | null; photo_count?: number };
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
    has_photo: mainPhotos(p).length > 0,
  });
}

/** The main colour's photos (first, then second angle), else the first live colour with one, else any. Storage paths: never put one in a reply. */
export function mainPhotos(p: DbProduct, angles: 1 | 2 = 1): string[] {
  const shown = (p.variants ?? []).filter((v) => v.photo);
  const v = shown.find((x) => x.is_main && x.is_active) ?? shown.find((x) => x.is_active) ?? shown[0];
  return v ? [v.photo, v.photo_2].slice(0, angles).filter((path): path is string => Boolean(path)) : [];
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

/** Enough to choose what to look at: photos of the colours on show, and their names. */
function photoFacts(p: DbProduct) {
  const live = (p.variants ?? []).filter((v) => v.is_active);
  return { photo_count: live.reduce((n, v) => n + (v.photo_count ?? (v.photo ? 1 : 0)), 0), colour_names: live.map((v) => scrubText(v.color_name)) };
}

export function formatSearch(data: { total: number; items: DbProduct[] }, page: { limit: number; offset: number; words: number }) {
  const next = page.offset + data.items.length;
  return assertSafePayload({
    total: data.total,
    offset: page.offset,
    next_offset: data.items.length > 0 && next < data.total ? next : null,
    products: data.items.map((p) => ({ ...formatProduct(p), ...photoFacts(p), ...(page.words > 0 ? { words_matched: `${p.words_matched ?? 0} of ${page.words}` } : {}) })),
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

/** What to try instead when a search finds nothing. */
export const categoryList = (t: DbTaxonomy) => assertSafePayload(t.categories.map((c) => ({ category: scrubText(c.name ?? ''), live: c.live, hidden: c.hidden })));

type DbHealth = {
  name: string; live: number; ready: number; limited: number; made_to_order: number; out_of_stock: number; not_recorded: number; hidden: number;
  missing_photos: number; missing_dimensions: number; missing_specs: number;
};
export type DbCatalogueHealth = { total: DbHealth | null; brands: DbHealth[]; categories: DbHealth[] };
const share = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);
const healthRow = (h: DbHealth) => ({
  live: h.live, ready_stock: h.ready, limited_stock: h.limited, made_to_order: h.made_to_order, out_of_stock: h.out_of_stock, stock_not_recorded: h.not_recorded, hidden: h.hidden,
  out_of_stock_percent: share(h.out_of_stock, h.live), missing_photos: h.missing_photos, missing_dimensions: h.missing_dimensions, missing_specifications: h.missing_specs,
});

/** Live products only, except `hidden`. The worst categories need at least three live products, or one item would read as 100%. */
export function formatHealth(d: DbCatalogueHealth) {
  const worst = d.categories
    .filter((c) => c.live >= 3 && c.out_of_stock > 0)
    .sort((a, b) => b.out_of_stock / b.live - a.out_of_stock / a.live || b.out_of_stock - a.out_of_stock)
    .slice(0, 8);
  return assertSafePayload({
    total: d.total ? healthRow(d.total) : null,
    brands: d.brands.map((b) => ({ brand_name: formatBrandLabel(b.name), ...healthRow(b) })),
    categories: d.categories.map((c) => ({ category: scrubText(c.name), ...healthRow(c) })),
    most_out_of_stock: worst.map((c) => ({ category: scrubText(c.name), out_of_stock: c.out_of_stock, live: c.live, out_of_stock_percent: share(c.out_of_stock, c.live) })),
  });
}

// ---- Briefings -----------------------------------------------------------------------------------------------------

type TopProduct = { name: string; sku_code: string; brand: string };
const topProduct = (p: TopProduct) => ({ name: scrubText(p.name), sku_code: p.sku_code, brand_name: formatBrandLabel(p.brand) });

export type DbSales = {
  visits: { total: number; showroom: number; expo: number; phone: number; field: number };
  quotations: number;
  top_products: (TopProduct & { pieces: number; quotations: number; availability?: string | null })[];
  /** 067. */
  top_categories?: { name: string; pieces: number; products: number }[];
  by_brand?: { name: string; pieces: number; products: number }[];
  /** True for a manager's key: `team` holds only them and the people who report to them. */
  team_only?: boolean;
  active_staff: number;
  team: { name: string; visits: number; quotations: number }[];
};

export function formatSales(d: DbSales, period: { period: string; from: string; to: string }) {
  return assertSafePayload({
    ...period,
    customers_attended: { total: d.visits.total, showroom: d.visits.showroom, expo: d.visits.expo, phone: d.visits.phone, field: d.visits.field },
    quotations: d.quotations,
    top_quoted_products: d.top_products.map((p) => ({ ...topProduct(p), pieces: Number(p.pieces), quotations: p.quotations, availability: p.availability ?? NOT_RECORDED })),
    top_quoted_categories: (d.top_categories ?? []).map((c) => ({ category: scrubText(c.name), pieces: Number(c.pieces), products: c.products })),
    quoted_by_brand: (d.by_brand ?? []).map((b) => ({ brand_name: formatBrandLabel(b.name), pieces: Number(b.pieces), products: b.products })),
    staff_shown: d.team_only ? 'You and your own team' : 'Everyone in sales',
    staff_active: d.active_staff,
    staff: d.team.map((s) => ({ name: scrubText(s.name), customers_attended: s.visits, quotations: s.quotations })),
  });
}

export const PENDING_FIELDS = [
  'products_to_approve', 'product_changes_to_approve', 'products_waiting_for_pricing', 'new_products_waiting_for_photos', 'new_staff_to_verify',
  'dealers_to_approve', 'dealer_team_logins_to_approve', 'dealer_seat_requests', 'complaints_awaiting_decision', 'complaints_without_salesperson',
  'staff_without_id_photo', 'dealers_without_logo',
] as const;
/** The two staff figures come for the owner only (067): left out for a manager, never shown as zero. */
export type DbPending = Partial<Record<(typeof PENDING_FIELDS)[number], number>> & { live_products_missing: { colour_photos: number; moq: number; packing: number; availability: number } };

export function formatPending(d: DbPending) {
  const { colour_photos, moq, packing, availability } = d.live_products_missing;
  const counts = Object.fromEntries(PENDING_FIELDS.filter((k) => d[k] != null).map((k) => [k, Number(d[k])]));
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

type DbDemandGroup = { name: string; saves: number; products: number; out_of_stock: number };
export type DbDemand = {
  saves: number;
  products: number;
  dealers: number;
  top_products: (TopProduct & { is_active: boolean; availability: string | null; saves: number })[];
  /** 067. */
  by_brand?: DbDemandGroup[];
  by_category?: DbDemandGroup[];
};

export function formatDemand(d: DbDemand) {
  return assertSafePayload({
    saves: d.saves,
    products_saved: d.products,
    dealers_saving: d.dealers,
    top_products: d.top_products.map((p) => ({ ...topProduct(p), availability: p.availability ?? NOT_RECORDED, is_active: p.is_active, dealers_who_saved_it: p.saves })),
    by_brand: (d.by_brand ?? []).map((b) => ({ brand_name: formatBrandLabel(b.name), saves: Number(b.saves), products: b.products, out_of_stock_products: b.out_of_stock })),
    by_category: (d.by_category ?? []).map((c) => ({ category: scrubText(c.name), saves: Number(c.saves), products: c.products, out_of_stock_products: c.out_of_stock })),
  });
}
