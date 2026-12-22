import { z } from 'zod';
import { parseBrand } from '@/lib/catalogue-shared';
import { SPEC_CHOICES, matchChoice } from '@/lib/specs';
import { BRANDS } from '@/lib/types';
import { productSchema, type ProductData } from '@/lib/validation/product';

/** Column order of the downloadable template. One row per colour variant. */
export const IMPORT_COLUMNS = [
  'sku_code',
  'name',
  'brand',
  'sub_brand',
  'categories',
  'tags',
  'dp_price',
  'mrp_price',
  'gst_rate',
  'pieces_per_set',
  'availability',
  'moq',
  'packing',
  'box_dimensions',
  'frame_material',
  'leg_base',
  'dimensions',
  'seat_height',
  'finish',
  'weight',
  'assembly',
  'care',
  'warranty',
  'manufacturer',
  'description',
  'manufacturer_info',
  'is_active',
  'variant_sku',
  'color_name',
  'color_hex',
  'price_delta',
  'is_hero',
] as const;

export const IMPORT_EXAMPLE_ROWS: Record<(typeof IMPORT_COLUMNS)[number], string | number>[] = [
  {
    sku_code: 'WL-DC-101', name: 'Oslo dining chair', brand: 'VESLA', sub_brand: '', categories: 'Dining Chair | Armless Chair',
    tags: 'solid wood | bestseller', dp_price: 2500, mrp_price: 5000, gst_rate: 18, pieces_per_set: 1,
    frame_material: 'Rubber wood', leg_base: 'Tapered wooden legs', dimensions: 'W 45 x D 52 x H 86 cm', finish: 'Walnut stain, fabric seat',
    weight: '6.5 kg', warranty: '1 year', availability: 'Ready stock', moq: '6 Nos', packing: 'Set of 2 · 1 Box', manufacturer: 'Vinmore',
    description: 'Curved back dining chair', seat_height: '46 cm', box_dimensions: 'L 62 x W 58 x H 95 cm', assembly: 'Pre-assembled', care: 'Wipe with a soft dry cloth', manufacturer_info: 'INDFURN', is_active: 'yes',
    variant_sku: 'WL-DC-101-WAL', color_name: 'Walnut', color_hex: '#5C3A21', price_delta: 0, is_hero: 'yes',
  },
  {
    sku_code: 'WL-DC-101', name: 'Oslo dining chair', brand: 'VESLA', sub_brand: '', categories: 'Dining Chair | Armless Chair',
    tags: '', dp_price: 2500, mrp_price: 5000, gst_rate: 18, pieces_per_set: 1, frame_material: '', leg_base: '', dimensions: '', finish: '',
    weight: '', warranty: '', availability: '', moq: '', packing: '', seat_height: '', box_dimensions: '', assembly: '', care: '', manufacturer: '', description: '', manufacturer_info: '', is_active: 'yes',
    variant_sku: 'WL-DC-101-BLK', color_name: 'Black', color_hex: '#1F1F1F', price_delta: 150, is_hero: 'no',
  },
  {
    sku_code: 'GN-MG-06', name: 'Mango stacking chair', brand: 'GENERAL', sub_brand: 'Mango', categories: 'Plastic Chair | Armless Chair',
    tags: '', dp_price: 650, mrp_price: 1100, gst_rate: 18, pieces_per_set: 6, frame_material: 'Polypropylene', leg_base: 'Metal frame with leg',
    dimensions: '', finish: '', weight: '', warranty: '', availability: 'Made to order', moq: '24 Nos', packing: 'Set of 6 · 1 Carton', manufacturer: 'Mango Furniture', description: 'Sold in cartons of 6', seat_height: '', box_dimensions: '', assembly: '', care: '', manufacturer_info: 'Mango Furniture', is_active: 'yes',
    variant_sku: '', color_name: 'Red', color_hex: '#B42318', price_delta: 0, is_hero: 'yes',
  },
];

const str = z.preprocess((v) => (v == null ? '' : String(v).trim()), z.string());
const num = (fallback?: number) =>
  z.preprocess((v) => {
    if (v == null || String(v).trim() === '') return fallback;
    const n = Number(String(v).replace(/[₹,\s]/g, ''));
    return Number.isNaN(n) ? v : n;
  }, z.number({ error: 'Must be a number' }));
const bool = (fallback: boolean) =>
  z.preprocess((v) => {
    if (v == null || String(v).trim() === '') return fallback;
    if (typeof v === 'boolean') return v;
    const s = String(v).trim().toLowerCase();
    if (['yes', 'y', 'true', '1'].includes(s)) return true;
    if (['no', 'n', 'false', '0'].includes(s)) return false;
    return v;
  }, z.boolean({ error: 'Use yes or no' }));
const list = z.preprocess(
  (v) => (v == null ? [] : String(v).split(/[|,;]/).map((s) => s.trim()).filter(Boolean)),
  z.array(z.string()),
);

export const importRowSchema = z.object({
  sku_code: str,
  name: str,
  // VESLA / WESTLA and Wonderwud / WONDERWOOD both import; the stored value stays the Postgres enum (WESTLA, WONDERWOOD, GENERAL).
  brand: z.preprocess((v) => parseBrand(v) ?? String(v ?? '').trim().toUpperCase(), z.enum(BRANDS, { error: 'Use VESLA, Wonderwud or General' })),
  sub_brand: str,
  categories: list,
  tags: list,
  dp_price: num(),
  mrp_price: num(),
  gst_rate: num(18),
  pieces_per_set: num(1),
  frame_material: str,
  leg_base: str,
  dimensions: str,
  finish: str,
  weight: str,
  warranty: str,
  availability: str,
  moq: str,
  packing: str,
  box_dimensions: str,
  seat_height: str,
  assembly: str,
  care: str,
  manufacturer: str,
  /** Older templates had a single `material` column: it fills frame_material when that column is empty. */
  material: str,
  description: str,
  manufacturer_info: str,
  is_active: bool(true),
  variant_sku: str,
  color_name: str,
  color_hex: str,
  price_delta: num(0),
  is_hero: bool(false),
});
export type ImportRow = z.output<typeof importRowSchema>;

export type RowIssue = { row: number; field: string; message: string };
export type ImportPlan = { products: ProductData[]; issues: RowIssue[]; warnings: RowIssue[]; rowCount: number };

function autoVariantSku(sku: string, color: string) {
  const c = color.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8) || 'STD';
  return `${sku}-${c}`.toUpperCase();
}

/**
 * Validate spreadsheet rows (objects keyed by header) and group them into products.
 * Product-level fields come from the first row of each sku_code; later rows only add colours.
 * `rowOffset` = spreadsheet row number of the first data row (2 when row 1 is the header).
 */
export function planImport(rows: Record<string, unknown>[], rowOffset = 2): ImportPlan {
  const issues: RowIssue[] = [];
  const warnings: RowIssue[] = [];
  const groups = new Map<string, { first: ImportRow; firstRow: number; variants: { row: number; data: ImportRow }[] }>();

  rows.forEach((raw, i) => {
    const rowNo = i + rowOffset;
    const parsed = importRowSchema.safeParse(raw);
    if (!parsed.success) {
      for (const iss of parsed.error.issues) issues.push({ row: rowNo, field: String(iss.path[0] ?? ''), message: iss.message });
      return;
    }
    const r = parsed.data;
    const key = r.sku_code.toUpperCase();
    if (!key) {
      issues.push({ row: rowNo, field: 'sku_code', message: 'Product code is required' });
      return;
    }
    const g = groups.get(key);
    if (!g) groups.set(key, { first: r, firstRow: rowNo, variants: [{ row: rowNo, data: r }] });
    else {
      if (r.name && r.name !== g.first.name) warnings.push({ row: rowNo, field: 'name', message: `Differs from row ${g.firstRow}; row ${g.firstRow} is used` });
      if (r.dp_price !== g.first.dp_price || r.mrp_price !== g.first.mrp_price)
        warnings.push({ row: rowNo, field: 'dp_price', message: `Prices differ from row ${g.firstRow}; row ${g.firstRow} is used (use price_delta for colour surcharges)` });
      g.variants.push({ row: rowNo, data: r });
    }
  });

  const products: ProductData[] = [];
  for (const [sku, g] of groups) {
    const f = g.first;
    const hasHero = g.variants.some((v) => v.data.is_hero);
    const candidate = {
      sku_code: sku,
      name: f.name,
      brand: f.brand,
      sub_brand: f.sub_brand,
      categories: f.categories,
      tags: f.tags,
      description: f.description,
      specs: {
        // Any capitalisation of a choice is accepted; anything else is reported against the row.
        availability: matchChoice(SPEC_CHOICES.availability!, f.availability) ?? f.availability,
        assembly: matchChoice(SPEC_CHOICES.assembly!, f.assembly) ?? f.assembly,
        box_dimensions: f.box_dimensions,
        seat_height: f.seat_height,
        care: f.care,
        moq: f.moq,
        packing: f.packing,
        manufacturer: f.manufacturer,
        frame_material: f.frame_material || f.material,
        leg_base: f.leg_base,
        dimensions: f.dimensions,
        finish: f.finish,
        weight: f.weight,
        warranty: f.warranty,
        extra: [],
      },
      manufacturer_info: f.manufacturer_info,
      dp_price: f.dp_price,
      mrp_price: f.mrp_price,
      gst_rate: f.gst_rate,
      pieces_per_set: f.pieces_per_set,
      is_active: f.is_active,
      variants: g.variants.map((v, idx) => ({
        variant_sku: v.data.variant_sku || autoVariantSku(sku, v.data.color_name),
        color_name: v.data.color_name,
        color_hex: v.data.color_hex ? v.data.color_hex.toUpperCase().replace(/^([0-9A-F]{6})$/, '#$1') : '',
        price_delta: v.data.price_delta,
        images: [],
        is_hero: hasHero ? v.data.is_hero : idx === 0,
        is_active: true,
      })),
    };
    const parsed = productSchema.safeParse(candidate);
    if (!parsed.success) {
      for (const iss of parsed.error.issues) {
        const [p0, p1, p2] = iss.path;
        const row = p0 === 'variants' && typeof p1 === 'number' ? g.variants[p1]?.row ?? g.firstRow : g.firstRow;
        issues.push({ row, field: String(p0 === 'variants' && p2 ? p2 : p0 ?? ''), message: iss.message });
      }
      continue;
    }
    products.push(parsed.data);
  }

  // A colour SKU may belong to only one product in the whole file; skip the later product.
  const owner = new Map<string, string>();
  const clashing = new Set<string>();
  for (const p of products)
    for (const v of p.variants) {
      const other = owner.get(v.variant_sku);
      if (other && other !== p.sku_code) {
        clashing.add(p.sku_code);
        issues.push({ row: groups.get(p.sku_code)?.firstRow ?? 0, field: 'variant_sku', message: `${v.variant_sku} is already used by ${other}; ${p.sku_code} skipped` });
      } else owner.set(v.variant_sku, p.sku_code);
    }

  return { products: products.filter((p) => !clashing.has(p.sku_code)), issues, warnings, rowCount: rows.length };
}
