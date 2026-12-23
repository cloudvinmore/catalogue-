// Product specifications (products.specs jsonb): the structured fields every product page shows first, in this order, then any
// custom details. Client-safe (used by the product form, the Excel import and the product page). Specs are shown to EVERY
// internal role, price-free ones included, so they must never carry a price: `specPriceProblem` refuses anything that looks like one.

export const OUT_OF_STOCK = 'Out of stock';
export const AVAILABILITY_OPTIONS = ['Ready stock', 'Made to order', 'Limited stock', OUT_OF_STOCK] as const;

/** Internal JSONB key inside `products.specs` holding variant UUIDs that are individually out of stock (zero SQL migration). */
export const OUT_OF_STOCK_VARIANTS_KEY = 'out_of_stock_variants';
/** Keys stored inside `products.specs` for app state only: never rendered in spec tables, PDFs, QR labels, or custom detail forms. */
export const INTERNAL_SPEC_KEYS: ReadonlySet<string> = new Set([OUT_OF_STOCK_VARIANTS_KEY]);

const SPEC_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type StockSummary = 'in_stock' | 'partial' | 'out_of_stock';

/** True for a stored `specs.availability` of "Out of stock". Cards, product pages, the kiosk and the enquiry text all ask here. */
export const isOutOfStock = (availability: unknown): boolean => typeof availability === 'string' && availability.trim().toLowerCase() === 'out of stock';

/** Normalized, deduplicated array of valid variant UUIDs marked out of stock inside `specs.out_of_stock_variants`. */
export function outOfStockVariantIds(specs: Record<string, unknown> | null | undefined): string[] {
  const raw = specs?.[OUT_OF_STOCK_VARIANTS_KEY];
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const clean = entry.trim().toLowerCase();
    if (!SPEC_UUID_RE.test(clean) || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out;
}

/** True when the whole product is out of stock OR the specific colour variant UUID is listed in `specs.out_of_stock_variants`. */
export function isVariantOutOfStock(specs: Record<string, unknown> | null | undefined, variantId: string | null | undefined): boolean {
  if (isOutOfStock(specs?.availability)) return true;
  if (!variantId) return false;
  return outOfStockVariantIds(specs).includes(variantId.trim().toLowerCase());
}

/**
 * Overall stock state across a product's active variants:
 * - `'out_of_stock'` if `specs.availability` is "Out of stock" OR every active variant is in `out_of_stock_variants`
 * - `'partial'` if some (not all) active variants are in `out_of_stock_variants`
 * - `'in_stock'` otherwise.
 */
export function stockSummary(specs: Record<string, unknown> | null | undefined, activeVariantIds: readonly string[]): StockSummary {
  if (isOutOfStock(specs?.availability)) return 'out_of_stock';
  const oos = new Set(outOfStockVariantIds(specs));
  if (oos.size === 0 || activeVariantIds.length === 0) return 'in_stock';
  const active = activeVariantIds.map((id) => id.trim().toLowerCase());
  const outCount = active.filter((id) => oos.has(id)).length;
  if (outCount === 0) return 'in_stock';
  return outCount === active.length ? 'out_of_stock' : 'partial';
}

/**
 * The one order of a product's colours, on every screen: colours in stock first, the main colour ahead of the rest, then by colour
 * code. Without it the same chair showed its squares in a different order on Home, the catalogue and its own page.
 */
export function inColourOrder<T extends { id: string; variant_sku: string; is_hero: boolean }>(specs: Record<string, unknown> | null | undefined, variants: readonly T[]): T[] {
  const out = new Set(outOfStockVariantIds(specs));
  return [...variants].sort(
    (a, b) =>
      Number(out.has(a.id.toLowerCase())) - Number(out.has(b.id.toLowerCase())) ||
      Number(b.is_hero) - Number(a.is_hero) ||
      a.variant_sku.localeCompare(b.variant_sku, 'en', { numeric: true }) ||
      a.id.localeCompare(b.id),
  );
}

export const ASSEMBLY_OPTIONS = ['Assembly required', 'Pre-assembled'] as const;

export const SPEC_FIELDS = [
  { key: 'availability', label: 'Availability', placeholder: '', max: 40 },
  { key: 'moq', label: 'MOQ', placeholder: '6 Nos', max: 100 },
  { key: 'packing', label: 'Packing', placeholder: 'Set of 6 · 2 Boxes', max: 100 },
  { key: 'frame_material', label: 'Frame material', placeholder: 'Powder-coated steel', max: 200 },
  { key: 'leg_base', label: 'Leg / base type', placeholder: 'Metal frame with leg', max: 200 },
  { key: 'dimensions', label: 'Product dimensions', placeholder: 'W 45 x D 52 x H 86 cm', max: 200 },
  { key: 'seat_height', label: 'Seat height', placeholder: '46 cm', max: 200 },
  { key: 'finish', label: 'Finish / upholstery', placeholder: 'Walnut stain, fabric seat', max: 200 },
  { key: 'weight', label: 'Product weight', placeholder: '6.5 kg', max: 100 },
  { key: 'box_dimensions', label: 'Box dimensions', placeholder: 'L 62 x W 58 x H 95 cm', max: 200 },
  { key: 'assembly', label: 'Assembly', placeholder: '', max: 40 },
  { key: 'care', label: 'Care instructions', placeholder: 'Wipe with a soft dry cloth', max: 300 },
  { key: 'warranty', label: 'Warranty', placeholder: '1 year', max: 100 },
  { key: 'manufacturer', label: 'Manufacturer', placeholder: 'Vinmore', max: 100 },
] as const;

/** Read when a product says nothing else. Shown, never stored. */
export const SPEC_DEFAULTS: Partial<Record<(typeof SPEC_FIELDS)[number]['key'], string>> = {
  warranty: 'As per product manual / warranty label',
  manufacturer: 'Vinmore',
};

export type SpecKey = (typeof SPEC_FIELDS)[number]['key'];
export const SPEC_KEYS = SPEC_FIELDS.map((f) => f.key) as SpecKey[];

/** Fields that take one of a fixed list (matched in any capitalisation); the others are free text. */
export const SPEC_CHOICES: Partial<Record<SpecKey, readonly string[]>> = { availability: AVAILABILITY_OPTIONS, assembly: ASSEMBLY_OPTIONS };

/** The stored spelling of a choice typed in any capitalisation, else undefined. */
export const matchChoice = (options: readonly string[], value: string) => options.find((o) => o.toLowerCase() === value.trim().toLowerCase());

/** Keys written before Update 3 that now mean a structured field (the old single "Material" box became "Frame material"). */
export const LEGACY_SPEC_KEYS: Record<string, SpecKey> = { material: 'frame_material' };

const LABEL: Record<string, string> = Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, f.label]));

/** What a stored key reads as: the structured label, else a snake_case key humanised (load_capacity -> Load capacity), else as typed. */
export function specLabel(key: string): string {
  const structured = LABEL[key] ?? LABEL[LEGACY_SPEC_KEYS[key] ?? ''];
  if (structured) return structured;
  if (/^[a-z0-9_]+$/.test(key)) {
    const words = key.replace(/_+/g, ' ').trim();
    return words.charAt(0).toUpperCase() + words.slice(1);
  }
  return key;
}

/** The structured field a custom detail name collides with (by key, label or legacy key), so the form can point to it. */
export function structuredFieldFor(name: string): (typeof SPEC_FIELDS)[number] | null {
  const n = name.trim().toLowerCase();
  const key = LEGACY_SPEC_KEYS[n] ?? n;
  return SPEC_FIELDS.find((f) => f.key === key || f.label.toLowerCase() === n) ?? null;
}

export type SpecRow = { key: string; label: string; value: string };

/**
 * Rows for the spec table: structured fields in their fixed order, then custom details A to Z. Empty values are dropped
 * (warranty and manufacturer fall back to SPEC_DEFAULTS) and a legacy key fills its structured field only when that field is empty.
 */
export function specRows(specs: Record<string, unknown> | null | undefined): SpecRow[] {
  const s = specs ?? {};
  const text = (v: unknown) => (v == null ? '' : String(v).trim());
  const rows: SpecRow[] = [];
  const used = new Set<string>();
  for (const f of SPEC_FIELDS) {
    // An older key, or a custom detail typed with this field's name, stands in for an empty field.
    const legacy = Object.keys(s).find((k) => !INTERNAL_SPEC_KEYS.has(k) && k !== f.key && structuredFieldFor(k)?.key === f.key && text(s[k]));
    const value = text(s[f.key]) || (legacy ? text(s[legacy]) : '') || (SPEC_DEFAULTS[f.key] ?? '');
    used.add(f.key);
    if (legacy && !text(s[f.key])) used.add(legacy);
    if (value) rows.push({ key: f.key, label: f.label, value });
  }
  const custom = Object.keys(s)
    .filter((k) => !INTERNAL_SPEC_KEYS.has(k) && !used.has(k) && text(s[k]))
    .map((k) => ({ key: k, label: specLabel(k), value: text(s[k]) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
  return [...rows, ...custom];
}

/**
 * True once a product records anything beyond its availability: a description, manufacturer text, or ANY other spec (the
 * structured fields, an older key like `material`, or a custom detail). `SPEC_DEFAULTS` and internal state keys (`out_of_stock_variants`)
 * never count: they are not buyer-facing details. While this is false, screens show `SpecsUpdatingCard` instead of a table of
 * dimensions, materials and packing; the moment real details are saved, it turns true by itself.
 */
export function hasDetailedSpecs(specs: Record<string, unknown> | null | undefined, description?: unknown, manufacturerInfo?: unknown): boolean {
  const filled = (v: unknown) => v != null && String(v).trim() !== '';
  if (filled(description) || filled(manufacturerInfo)) return true;
  // A custom detail typed as "Availability" is still the availability field, not a detail; internal keys are never details.
  return Object.entries(specs ?? {}).some(([key, value]) => !INTERNAL_SPEC_KEYS.has(key) && structuredFieldFor(key)?.key !== 'availability' && filled(value));
}

/**
 * The spec table a buyer reads: the full `specRows` once the product has details, otherwise only what is really stored (the
 * availability) with none of the made-up warranty and manufacturer lines, so a product still being written up shows no fake facts.
 */
export function shownSpecRows(specs: Record<string, unknown> | null | undefined, description?: unknown, manufacturerInfo?: unknown): { detailed: boolean; rows: SpecRow[] } {
  const detailed = hasDetailedSpecs(specs, description, manufacturerInfo);
  const rows = specRows(specs);
  return { detailed, rows: detailed ? rows : rows.filter((r) => r.key === 'availability') };
}

const PRICE_NAME = /\b(price|prices|mrp|dp|cost|rate|rates|tariff)\b|₹/i;
const PRICE_VALUE = /₹|\b(rs|inr)\.?\s*\d|\/-|\b(mrp|dp|price)\b/i;

/** Specs reach warehouse staff, so a price written into one would leak. Returns a message when a name or value looks like a price. */
export function specPriceProblem(name: string, value: string): string | null {
  if (PRICE_NAME.test(name)) return 'Prices go in the price fields. Specifications are shown to staff who see no prices.';
  if (PRICE_VALUE.test(value)) return 'Remove the price: specifications are shown to staff who see no prices.';
  return null;
}
