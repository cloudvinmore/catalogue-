// Product specifications (products.specs jsonb): the structured fields every product page shows first, in this order, then any
// custom details. Client-safe (used by the product form, the Excel import and the product page). Specs are shown to EVERY
// internal role, price-free ones included, so they must never carry a price: `specPriceProblem` refuses anything that looks like one.

export const OUT_OF_STOCK = 'Out of stock';
export const AVAILABILITY_OPTIONS = ['Ready stock', 'Made to order', 'Limited stock', OUT_OF_STOCK] as const;

/** True for a stored `specs.availability` of "Out of stock". Cards, product pages, the kiosk and the enquiry text all ask here. */
export const isOutOfStock = (availability: unknown): boolean => typeof availability === 'string' && availability.trim().toLowerCase() === 'out of stock';

export const SPEC_FIELDS = [
  { key: 'availability', label: 'Availability', placeholder: '', max: 40 },
  { key: 'moq', label: 'MOQ', placeholder: '6 Nos', max: 100 },
  { key: 'packing', label: 'Packing', placeholder: 'Set of 6 · 2 Boxes', max: 100 },
  { key: 'frame_material', label: 'Frame material', placeholder: 'Powder-coated steel', max: 200 },
  { key: 'leg_base', label: 'Leg / base type', placeholder: 'Metal frame with leg', max: 200 },
  { key: 'dimensions', label: 'Dimensions', placeholder: 'W 45 x D 52 x H 86 cm', max: 200 },
  { key: 'finish', label: 'Finish / upholstery', placeholder: 'Walnut stain, fabric seat', max: 200 },
  { key: 'weight', label: 'Weight', placeholder: '6.5 kg', max: 100 },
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

/** Keys written before Update 3 that now mean a structured field (the old single "Material" box became "Frame material"). */
export const LEGACY_SPEC_KEYS: Record<string, SpecKey> = { material: 'frame_material' };

const LABEL: Record<string, string> = Object.fromEntries(SPEC_FIELDS.map((f) => [f.key, f.label]));

/** What a stored key reads as: the structured label, else a snake_case key humanised (seat_height -> Seat height), else as typed. */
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
    const legacy = Object.keys(s).find((k) => k !== f.key && structuredFieldFor(k)?.key === f.key && text(s[k]));
    const value = text(s[f.key]) || (legacy ? text(s[legacy]) : '') || (SPEC_DEFAULTS[f.key] ?? '');
    used.add(f.key);
    if (legacy && !text(s[f.key])) used.add(legacy);
    if (value) rows.push({ key: f.key, label: f.label, value });
  }
  const custom = Object.keys(s)
    .filter((k) => !used.has(k) && text(s[k]))
    .map((k) => ({ key: k, label: specLabel(k), value: text(s[k]) }))
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { sensitivity: 'base' }));
  return [...rows, ...custom];
}

/**
 * True once a product records anything beyond its availability: a description, manufacturer text, or ANY other spec (the
 * structured fields, an older key like `material`, or a custom detail). `SPEC_DEFAULTS` never count: they are shown, not stored, so
 * a product with no details must not look as if it had some. While this is false, screens show `SpecsUpdatingCard` instead of a
 * table of dimensions, materials and packing; the moment real details are saved, it turns true by itself.
 */
export function hasDetailedSpecs(specs: Record<string, unknown> | null | undefined, description?: unknown, manufacturerInfo?: unknown): boolean {
  const filled = (v: unknown) => v != null && String(v).trim() !== '';
  if (filled(description) || filled(manufacturerInfo)) return true;
  // A custom detail typed as "Availability" is still the availability field, not a detail.
  return Object.entries(specs ?? {}).some(([key, value]) => structuredFieldFor(key)?.key !== 'availability' && filled(value));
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
