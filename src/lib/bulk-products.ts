// Bulk product import / update (051): reading a sheet where a blank cell means "leave this as it is", and working out, product by
// product, what a Manager would write or what Digital Marketing would send for approval. Pure functions, client-safe: the browser
// reads the file with parseSheet, the server (src/lib/bulk-products-server.ts) re-validates what it is sent and plans against the
// live rows. Nothing here reads a database, so the same code is easy to test.
//
// Who may see what: a plan for `media` access (Digital Marketing, Graphics) is built from price-free reads only. It never holds a
// live DP, MRP, GST rate or colour price, so the items it returns cannot show one. A `full` plan (manage_products) reads them.

import { z } from 'zod';
import { formatBrandLabel, parseBrand } from '@/lib/catalogue-shared';
import { formatRupees, marginIsNegative } from '@/lib/money';
import type { ProposedChanges } from '@/lib/product-changes';
import { ASSEMBLY_OPTIONS, AVAILABILITY_OPTIONS, OUT_OF_STOCK_VARIANTS_KEY, SPEC_CHOICES, SPEC_FIELDS, isOutOfStock, matchChoice, outOfStockVariantIds, specLabel, specPriceProblem } from '@/lib/specs';
import { BRANDS, type Brand } from '@/lib/types';
import { GST_RATES, specsFromJson, specsToJson } from '@/lib/validation/product';

export type BulkAccess = 'full' | 'media';

/** Rows one upload may hold. */
export const MAX_SHEET_ROWS = 3000;
/** Products per request to the server. A product with many colours is still one product. */
export const CHUNK_PRODUCTS = 60;

const SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,39}$/;
const VARIANT_SKU_RE = /^[A-Z0-9][A-Z0-9._-]{1,49}$/;
const MAX_MONEY = 9_999_999;

/* ------------------------------------------------------------------------------------------------------------------ */
/* What the sheet says (sparse: a blank cell is not here at all)                                                        */
/* ------------------------------------------------------------------------------------------------------------------ */

const text = (max: number) => z.string().trim().min(1).max(max);
const money = z.number().finite().gt(0).max(MAX_MONEY);
const specText = (max: number) => z.string().trim().min(1).max(max).optional();

const sheetSpecs = z.strictObject({
  availability: z.enum(AVAILABILITY_OPTIONS).optional(),
  moq: specText(100),
  packing: specText(100),
  box_dimensions: specText(200),
  frame_material: specText(200),
  leg_base: specText(200),
  dimensions: specText(200),
  seat_height: specText(200),
  finish: specText(200),
  weight: specText(100),
  assembly: z.enum(ASSEMBLY_OPTIONS).optional(),
  care: specText(300),
  warranty: specText(100),
  manufacturer: specText(100),
});

const sheetVariant = z.strictObject({
  row: z.number().int().min(1).max(1_000_000),
  variant_sku: z.string().trim().toUpperCase().regex(VARIANT_SKU_RE).optional(),
  color_name: text(60).optional(),
  color_hex: z.string().regex(/^#[0-9A-F]{6}$/).optional(),
  price_delta: z.number().finite().min(-MAX_MONEY).max(MAX_MONEY).optional(),
  is_hero: z.boolean().optional(),
});

/** One product of the sheet: the first non-blank value of each column across its rows, and one entry per colour row. */
export const sheetProductSchema = z.strictObject({
  sku_code: z.string().trim().toUpperCase().regex(SKU_RE),
  row: z.number().int().min(1).max(1_000_000),
  fields: z.strictObject({
    name: text(200).optional(),
    brand: z.enum(BRANDS).optional(),
    sub_brand: text(60).optional(),
    categories: z.array(text(60)).min(1).max(12).optional(),
    tags: z.array(text(40)).max(20).optional(),
    description: text(4000).optional(),
    manufacturer_info: text(1000).optional(),
    dp_price: money.optional(),
    mrp_price: money.optional(),
    gst_rate: z.number().refine((v) => (GST_RATES as readonly number[]).includes(v), 'Choose a GST rate').optional(),
    pieces_per_set: z.number().int().min(1).max(500).optional(),
    is_active: z.boolean().optional(),
    specs: sheetSpecs.optional(),
  }),
  variants: z.array(sheetVariant).max(30),
});
export type SheetProduct = z.output<typeof sheetProductSchema>;
export type SheetFields = SheetProduct['fields'];
export type SheetVariant = SheetProduct['variants'][number];

export const sheetProductsSchema = z.array(sheetProductSchema).min(1).max(100);

/* ------------------------------------------------------------------------------------------------------------------ */
/* Reading rows                                                                                                          */
/* ------------------------------------------------------------------------------------------------------------------ */

export type SheetRow = { row: number; cells: Record<string, unknown> };
export type RowIssue = { row: number; field: string; message: string };
export type SheetParse = { products: SheetProduct[]; issues: RowIssue[]; warnings: RowIssue[]; rowCount: number; skippedSkus: string[] };

export function normalizeHeader(h: string) {
  return h.trim().toLowerCase().replace(/[\s-]+/g, '_');
}

function cellText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'boolean') return v ? 'yes' : 'no';
  return String(v).trim();
}

/** "1,250", "₹ 1250", "1250.0" -> 1250; anything else is not a number. */
function toNumber(raw: string): number | null {
  const n = Number(raw.replace(/[₹,\s]/g, ''));
  return raw !== '' && Number.isFinite(n) ? n : null;
}

function toBool(raw: string): boolean | null {
  const s = raw.toLowerCase();
  if (['yes', 'y', 'true', '1'].includes(s)) return true;
  if (['no', 'n', 'false', '0'].includes(s)) return false;
  return null;
}

const toList = (raw: string) => raw.split(/[|,;]/).map((s) => s.trim()).filter(Boolean);

export function autoVariantSku(sku: string, color: string) {
  const c = color.toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 8) || 'STD';
  return `${sku}-${c}`.toUpperCase();
}

type RowRead = { sku: string; fields: SheetFields; variant: Omit<SheetVariant, 'row'> | null };

/** One row, every problem reported against its column. Blank cells are simply absent from the result. */
function readRow(cells: Record<string, string>, push: (field: string, message: string) => void): RowRead {
  const get = (k: string) => cells[k] ?? '';
  const f: SheetFields = {};
  const longText = (key: 'name' | 'sub_brand' | 'description' | 'manufacturer_info', max: number) => {
    const v = get(key);
    if (!v) return;
    if (v.length > max) push(key, `At most ${max} characters`);
    else f[key] = v;
  };
  const amount = (key: 'dp_price' | 'mrp_price') => {
    const raw = get(key);
    if (!raw) return;
    const n = toNumber(raw);
    if (n === null) push(key, 'Must be a number');
    else if (n <= 0) push(key, 'Enter a price above ₹0');
    else if (n > MAX_MONEY) push(key, 'Too large');
    else f[key] = n;
  };

  const sku = get('sku_code').toUpperCase();
  if (!sku) push('sku_code', 'Product code is required');
  else if (!SKU_RE.test(sku)) push('sku_code', 'Use 2 to 40 letters, numbers, dash, dot or underscore');

  longText('name', 200);
  longText('sub_brand', 60);
  longText('description', 4000);
  longText('manufacturer_info', 1000);

  if (get('brand')) {
    const b = parseBrand(get('brand'));
    if (b) f.brand = b;
    else push('brand', 'Use VESLA, Wonderwud or General');
  }
  if (get('categories')) {
    const list = toList(get('categories'));
    if (!list.length || list.length > 12 || list.some((c) => c.length > 60)) push('categories', 'Add 1 to 12 categories of at most 60 characters');
    else f.categories = list;
  }
  if (get('tags')) {
    const list = toList(get('tags'));
    if (list.length > 20 || list.some((t) => t.length > 40)) push('tags', 'At most 20 tags of 40 characters');
    else f.tags = list;
  }

  amount('dp_price');
  amount('mrp_price');
  if (get('gst_rate')) {
    const n = toNumber(get('gst_rate'));
    if (n === null || !(GST_RATES as readonly number[]).includes(n)) push('gst_rate', `Use one of ${GST_RATES.join(', ')}`);
    else f.gst_rate = n;
  }
  if (get('pieces_per_set')) {
    const n = toNumber(get('pieces_per_set'));
    if (n === null || !Number.isInteger(n) || n < 1 || n > 500) push('pieces_per_set', 'A whole number from 1 to 500');
    else f.pieces_per_set = n;
  }
  if (get('is_active')) {
    const b = toBool(get('is_active'));
    if (b === null) push('is_active', 'Use yes or no');
    else f.is_active = b;
  }

  const specs: Record<string, string> = {};
  for (const field of SPEC_FIELDS) {
    // The older single `material` column fills frame material when that one is empty.
    const raw = get(field.key) || (field.key === 'frame_material' ? get('material') : '');
    if (!raw) continue;
    let value = raw;
    const options = SPEC_CHOICES[field.key];
    if (options) {
      const option = matchChoice(options, raw);
      if (!option) {
        push(field.key, `Use ${options.slice(0, -1).join(', ')} or ${options.at(-1)}`);
        continue;
      }
      value = option;
    }
    if (value.length > field.max) {
      push(field.key, `At most ${field.max} characters`);
      continue;
    }
    const problem = specPriceProblem(field.label, value);
    if (problem) {
      push(field.key, problem);
      continue;
    }
    specs[field.key] = value;
  }
  if (Object.keys(specs).length) f.specs = specs as SheetFields['specs'];

  const v: Omit<SheetVariant, 'row'> = {};
  if (get('variant_sku')) {
    const s = get('variant_sku').toUpperCase();
    if (VARIANT_SKU_RE.test(s)) v.variant_sku = s;
    else push('variant_sku', 'Use 2 to 50 letters, numbers, dash, dot or underscore');
  }
  if (get('color_name')) {
    if (get('color_name').length > 60) push('color_name', 'At most 60 characters');
    else v.color_name = get('color_name');
  }
  if (get('color_hex')) {
    const hex = get('color_hex').toUpperCase().replace(/^#?/, '#');
    if (/^#[0-9A-F]{6}$/.test(hex)) v.color_hex = hex;
    else push('color_hex', 'Use #RRGGBB');
  }
  if (get('price_delta')) {
    const n = toNumber(get('price_delta'));
    if (n === null) push('price_delta', 'Must be a number');
    else if (Math.abs(n) > MAX_MONEY) push('price_delta', 'Too large');
    else v.price_delta = n;
  }
  if (get('is_hero')) {
    const b = toBool(get('is_hero'));
    if (b === null) push('is_hero', 'Use yes or no');
    else v.is_hero = b;
  }
  return { sku, fields: f, variant: Object.keys(v).length ? v : null };
}

/**
 * Validate sheet rows and group them into products by sku_code. A blank cell is "not given". The first non-blank value of a
 * column wins for the product (a later row that disagrees is reported). A product with any problem row is left out whole, so
 * a half-read product is never sent. Row numbers are the spreadsheet's own.
 */
export function parseSheet(rows: SheetRow[]): SheetParse {
  const issues: RowIssue[] = [];
  const warnings: RowIssue[] = [];
  type Group = { sku: string; row: number; fields: SheetFields; variants: SheetVariant[]; bad: boolean };
  const groups = new Map<string, Group>();
  const badSkus = new Set<string>();

  for (const { row, cells: rawCells } of rows) {
    const cells: Record<string, string> = {};
    for (const [k, v] of Object.entries(rawCells)) {
      const t = cellText(v);
      if (t) cells[normalizeHeader(k)] = t;
    }
    let bad = false;
    const read = readRow(cells, (field, message) => {
      bad = true;
      issues.push({ row, field, message });
    });
    if (bad) {
      if (SKU_RE.test(read.sku)) badSkus.add(read.sku);
      continue;
    }
    let g = groups.get(read.sku);
    if (!g) {
      g = { sku: read.sku, row, fields: {}, variants: [], bad: false };
      groups.set(read.sku, g);
    }
    mergeFields(g.fields, read.fields, (field, message) => warnings.push({ row, field, message: `${message} (row ${g.row} is used)` }));
    if (read.variant) g.variants.push({ row, ...read.variant });
  }

  const products: SheetProduct[] = [];
  const skipped: string[] = [];
  const colourOwner = new Map<string, string>();
  for (const g of groups.values()) {
    if (badSkus.has(g.sku)) {
      skipped.push(g.sku);
      continue;
    }
    let problem: RowIssue | null = null;
    const seenSku = new Set<string>();
    const seenName = new Set<string>();
    for (const v of g.variants) {
      if (v.variant_sku) {
        if (seenSku.has(v.variant_sku)) problem = { row: v.row, field: 'variant_sku', message: `${v.variant_sku} is listed twice for ${g.sku}` };
        seenSku.add(v.variant_sku);
      } else if (v.color_name) {
        const key = v.color_name.toLowerCase();
        if (seenName.has(key)) problem = { row: v.row, field: 'color_name', message: `${v.color_name} is listed twice for ${g.sku}` };
        seenName.add(key);
      }
    }
    if (g.variants.filter((v) => v.is_hero).length > 1) problem = { row: g.row, field: 'is_hero', message: 'Only one colour can be the main colour' };
    for (const v of g.variants) {
      if (!v.variant_sku) continue;
      const other = colourOwner.get(v.variant_sku);
      if (other && other !== g.sku) problem = { row: v.row, field: 'variant_sku', message: `${v.variant_sku} is already used by ${other}` };
      else colourOwner.set(v.variant_sku, g.sku);
    }
    if (problem) {
      issues.push(problem);
      skipped.push(g.sku);
      continue;
    }
    const parsed = sheetProductSchema.safeParse({ sku_code: g.sku, row: g.row, fields: g.fields, variants: g.variants });
    if (!parsed.success) {
      issues.push({ row: g.row, field: String(parsed.error.issues[0]?.path.at(-1) ?? ''), message: parsed.error.issues[0]?.message ?? 'Check this row' });
      skipped.push(g.sku);
      continue;
    }
    products.push(parsed.data);
  }
  return { products, issues, warnings, rowCount: rows.length, skippedSkus: skipped };
}

/** First non-blank wins; a later, different value is a warning (prices differing per colour use price_delta). */
function mergeFields(into: SheetFields, add: SheetFields, warn: (field: string, message: string) => void) {
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  for (const key of Object.keys(add) as (keyof SheetFields)[]) {
    if (key === 'specs') continue;
    const incoming = add[key];
    if (incoming === undefined) continue;
    if (into[key] === undefined) (into as Record<string, unknown>)[key] = incoming;
    else if (!same(into[key], incoming)) warn(key, 'Does not match the first row for this product code');
  }
  if (add.specs) {
    const specs = (into.specs ??= {}) as Record<string, string | undefined>;
    for (const [key, incoming] of Object.entries(add.specs as Record<string, string | undefined>)) {
      if (incoming === undefined) continue;
      if (specs[key] === undefined) specs[key] = incoming;
      else if (specs[key] !== incoming) warn(key, 'Does not match the first row for this product code');
    }
  }
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* What is there now                                                                                                     */
/* ------------------------------------------------------------------------------------------------------------------ */

export type ExistingVariant = {
  id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  images: string[];
  is_hero: boolean;
  is_active: boolean;
  /** null when the reader may not see it. */
  price_delta: number | null;
};

export type ExistingProduct = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  tags: string[];
  description: string | null;
  /** null = not known to the reader. */
  manufacturer_info: string | null;
  specs: Record<string, unknown> | null;
  pieces_per_set: number;
  is_active: boolean;
  publish_status: string;
  /** All three are null for a reader without manage_products: they are never read for one. */
  mrp_price: number | null;
  dp_price: number | null;
  gst_rate: number | null;
  variants: ExistingVariant[];
};

/* ------------------------------------------------------------------------------------------------------------------ */
/* The plan                                                                                                              */
/* ------------------------------------------------------------------------------------------------------------------ */

export type FieldChange = {
  key: string;
  label: string;
  /** null = nothing recorded, or (for a proposed price) not shown to this reader. */
  before: string | null;
  after: string;
  /** A long value: the summary names it without printing it. */
  long?: boolean;
  /** Something asked for or created, with no earlier value to compare: the summary shows only what it will be. */
  proposal?: boolean;
};
export type PlanKind = 'new' | 'update' | 'request' | 'unchanged' | 'error';
export type PlanItem = { sku: string; row: number; name: string; kind: PlanKind; changes: FieldChange[]; notes: string[]; error?: string };

/** A product for admin_upsert_products (a Manager or the owner). Photos of existing colours are carried through untouched. */
export type UpsertVariant = { id?: string; variant_sku: string; color_name: string; color_hex: string | null; price_delta: number; images: string[]; is_hero: boolean; is_active: boolean };
export type UpsertProduct = {
  id?: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string;
  categories: string[];
  tags: string[];
  description: string;
  specs: Record<string, unknown>;
  manufacturer_info: string;
  dp_price: number;
  mrp_price: number;
  gst_rate: number;
  pieces_per_set: number;
  is_active: boolean;
  publish_status?: 'PENDING_MEDIA';
  variants: UpsertVariant[];
};

/** A new product for bulk_submit_product_drafts (051). Prices are optional proposals. */
export type DraftProduct = {
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand?: string;
  categories: string[];
  tags: string[];
  description?: string;
  specs: Record<string, string>;
  manufacturer_info?: string;
  pieces_per_set: number;
  mrp_price?: number;
  dp_price?: number;
  gst_rate: number;
  variants: { variant_sku: string; color_name: string; color_hex?: string; price_delta: number; is_hero: boolean }[];
};

export type PlanWrite =
  | { kind: 'upsert'; product: UpsertProduct }
  | { kind: 'draft'; product: DraftProduct }
  | { kind: 'request'; productId: string; changes: ProposedChanges };
export type PlanOutcome = { item: PlanItem; write: PlanWrite | null };

const STATUS_NOTE: Record<string, string> = {
  PENDING_MEDIA: 'is already waiting for photos (Pending, Photos required)',
  PENDING_PRICING: 'is waiting for a price (Pending, Pricing required)',
  CHANGES_REQUESTED: 'was sent back for changes (Pending, My submissions)',
  PENDING_APPROVAL: 'is waiting for approval (Pending, Product approvals)',
  REJECTED: 'was rejected earlier. Delete it from Products before importing it again',
};

const norm = (s: string | null | undefined) => (s ?? '').trim();
const sameSet = (a: string[], b: string[]) => a.length === b.length && [...a].sort().join('\u0000') === [...b].sort().join('\u0000');
const rupees = (n: number) => formatRupees(n);

/** Which of a product's colours a sheet row means: by colour SKU, else by colour name. */
function findColour(colours: ExistingVariant[], v: SheetVariant): ExistingVariant | undefined {
  if (v.variant_sku) return colours.find((c) => c.variant_sku.toUpperCase() === v.variant_sku);
  if (v.color_name) return colours.find((c) => c.color_name.trim().toLowerCase() === v.color_name!.toLowerCase());
  return undefined;
}

type Taken = ReadonlyMap<string, string>;

/**
 * Plan one product of the sheet against what exists. `existing` null = a new SKU. Everything a person typed is judged here; the
 * database judges it again when it is written. A plan for `media` access receives no price from the live row and returns none.
 */
export function planProduct(sheet: SheetProduct, existing: ExistingProduct | null, access: BulkAccess, taken: Taken): PlanOutcome {
  const base = { sku: sheet.sku_code, row: sheet.row, name: sheet.fields.name ?? existing?.name ?? '', changes: [] as FieldChange[], notes: [] as string[] };
  const fail = (error: string): PlanOutcome => ({ item: { ...base, kind: 'error', error }, write: null });
  if (!existing) return planNew(sheet, access, taken, base, fail);
  if (existing.publish_status !== 'PUBLISHED') return fail(`This product ${STATUS_NOTE[existing.publish_status] ?? 'is not live yet'}.`);
  return access === 'full' ? planUpdate(sheet, existing, taken, base, fail) : planRequest(sheet, existing, base, fail);
}

type Base = { sku: string; row: number; name: string; changes: FieldChange[]; notes: string[] };
type Fail = (error: string) => PlanOutcome;

/* ---- a new SKU ---- */

function planNew(sheet: SheetProduct, access: BulkAccess, taken: Taken, base: Base, fail: Fail): PlanOutcome {
  const f = sheet.fields;
  if (!f.name) return fail('A new product needs a name.');
  if (!f.brand) return fail('A new product needs a brand.');
  if (!f.categories?.length) return fail('A new product needs at least one category.');
  const { dp_price: dp, mrp_price: mrp } = f;
  if (access === 'full') {
    if (dp === undefined || mrp === undefined) return fail('A new product needs both DP and MRP.');
  } else if ((dp === undefined) !== (mrp === undefined)) {
    return fail('Fill both DP and MRP, or leave both blank.');
  }
  if (dp !== undefined && mrp !== undefined && mrp < dp) return fail('MRP should not be below DP.');
  if (!sheet.variants.length) return fail('A new product needs at least one colour (color_name).');

  const colours: UpsertVariant[] = [];
  const seen = new Set<string>();
  for (const v of sheet.variants) {
    if (!v.color_name) return fail(`Row ${v.row}: every colour needs a color_name.`);
    const sku = v.variant_sku ?? autoVariantSku(sheet.sku_code, v.color_name);
    if (!VARIANT_SKU_RE.test(sku)) return fail(`Row ${v.row}: colour code ${sku} is not valid. Enter it in the variant_sku column.`);
    if (seen.has(sku)) return fail(`Colour code ${sku} appears twice. Give each colour its own variant_sku.`);
    seen.add(sku);
    if (taken.has(sku)) return fail(`Colour code ${sku} is already used by another product.`);
    const delta = v.price_delta ?? 0;
    if (dp !== undefined && mrp !== undefined && Math.min(dp, mrp) + delta <= 0) return fail(`${v.color_name}: the colour price change brings a price to zero or below.`);
    colours.push({ variant_sku: sku, color_name: v.color_name, color_hex: v.color_hex ?? null, price_delta: delta, images: [], is_hero: v.is_hero === true, is_active: true });
  }
  if (colours.filter((c) => c.is_hero).length > 1) return fail('Only one colour can be the main colour.');
  if (!colours.some((c) => c.is_hero)) colours[0].is_hero = true;

  const changes: FieldChange[] = [{ key: 'colours', label: 'Colours', before: null, after: String(colours.length) }];
  if (dp !== undefined && mrp !== undefined) {
    changes.push({ key: 'dp_price', label: access === 'full' ? 'DP' : 'Proposed DP', before: null, after: rupees(dp), proposal: true });
    changes.push({ key: 'mrp_price', label: access === 'full' ? 'MRP' : 'Proposed MRP', before: null, after: rupees(mrp), proposal: true });
  }
  const notes = [...base.notes, access === 'full' ? 'Saved hidden until photos are added.' : 'Saved as a draft waiting for photos. A Manager approves it before it goes live.'];
  if (access === 'media' && dp === undefined) notes.push('No prices proposed: a Manager sets them once the photos are in.');
  if (dp !== undefined && mrp !== undefined && marginIsNegative(dp, mrp, f.gst_rate ?? 18)) notes.push('Check margin: DP + GST is above MRP.');
  const item: PlanItem = { ...base, name: f.name, kind: 'new', changes, notes };

  const specs = { ...(f.specs ?? {}) } as Record<string, string>;
  if (access === 'full') {
    const product: UpsertProduct = {
      sku_code: sheet.sku_code,
      name: f.name,
      brand: f.brand,
      sub_brand: f.sub_brand ?? '',
      categories: f.categories,
      tags: f.tags ?? [],
      description: f.description ?? '',
      specs,
      manufacturer_info: f.manufacturer_info ?? '',
      dp_price: dp as number,
      mrp_price: mrp as number,
      gst_rate: f.gst_rate ?? 18,
      pieces_per_set: f.pieces_per_set ?? 1,
      is_active: true,
      publish_status: 'PENDING_MEDIA',
      variants: colours,
    };
    return { item, write: { kind: 'upsert', product } };
  }
  const draft: DraftProduct = {
    sku_code: sheet.sku_code,
    name: f.name,
    brand: f.brand,
    ...(f.sub_brand ? { sub_brand: f.sub_brand } : {}),
    categories: f.categories,
    tags: f.tags ?? [],
    ...(f.description ? { description: f.description } : {}),
    specs,
    ...(f.manufacturer_info ? { manufacturer_info: f.manufacturer_info } : {}),
    pieces_per_set: f.pieces_per_set ?? 1,
    ...(dp !== undefined && mrp !== undefined ? { dp_price: dp, mrp_price: mrp } : {}),
    gst_rate: f.gst_rate ?? 18,
    variants: colours.map((c) => ({ variant_sku: c.variant_sku, color_name: c.color_name, ...(c.color_hex ? { color_hex: c.color_hex } : {}), price_delta: c.price_delta, is_hero: c.is_hero })),
  };
  return { item, write: { kind: 'draft', product: draft } };
}

/** What the stored specs say once an older key is read as its structured field; custom details are kept. */
const flatSpecs = (specs: Record<string, unknown> | null) => specsToJson(specsFromJson(specs));

/* ---- a live product, changed by a Manager or the owner ---- */

function planUpdate(sheet: SheetProduct, ex: ExistingProduct, taken: Taken, base: Base, fail: Fail): PlanOutcome {
  const f = sheet.fields;
  const changes: FieldChange[] = [];
  const notes = [...base.notes];
  const add = (key: string, label: string, before: string | null, after: string, opts: { long?: boolean; proposal?: boolean } = {}) => changes.push({ key, label, before, after, ...opts });

  const next = {
    name: ex.name,
    brand: ex.brand,
    sub_brand: norm(ex.sub_brand),
    categories: ex.categories,
    tags: ex.tags,
    description: norm(ex.description),
    manufacturer_info: norm(ex.manufacturer_info),
    dp: Number(ex.dp_price),
    mrp: Number(ex.mrp_price),
    gst: Number(ex.gst_rate),
    pieces: ex.pieces_per_set,
    active: ex.is_active,
  };
  if (f.name !== undefined && f.name !== ex.name) {
    add('name', 'Name', ex.name, f.name, { long: true });
    next.name = f.name;
  }
  if (f.brand !== undefined && f.brand !== ex.brand) {
    add('brand', 'Brand', formatBrandLabel(ex.brand), formatBrandLabel(f.brand));
    next.brand = f.brand;
  }
  if (f.sub_brand !== undefined && f.sub_brand !== next.sub_brand) {
    add('sub_brand', 'Sub-brand', next.sub_brand || null, f.sub_brand);
    next.sub_brand = f.sub_brand;
  }
  if (f.categories !== undefined && !sameSet(f.categories, ex.categories)) {
    add('categories', 'Categories', ex.categories.join(', ') || null, f.categories.join(', '), { long: true });
    next.categories = f.categories;
  }
  if (f.tags !== undefined && !sameSet(f.tags, ex.tags)) {
    add('tags', 'Tags', ex.tags.join(', ') || null, f.tags.join(', '), { long: true });
    next.tags = f.tags;
  }
  if (f.description !== undefined && f.description !== next.description) {
    add('description', 'Description', next.description || null, f.description, { long: true });
    next.description = f.description;
  }
  if (f.manufacturer_info !== undefined && f.manufacturer_info !== next.manufacturer_info) {
    add('manufacturer_info', 'Manufacturer info', next.manufacturer_info || null, f.manufacturer_info, { long: true });
    next.manufacturer_info = f.manufacturer_info;
  }
  if (f.dp_price !== undefined && f.dp_price !== next.dp) {
    add('dp_price', 'DP', rupees(next.dp), rupees(f.dp_price));
    next.dp = f.dp_price;
  }
  if (f.mrp_price !== undefined && f.mrp_price !== next.mrp) {
    add('mrp_price', 'MRP', rupees(next.mrp), rupees(f.mrp_price));
    next.mrp = f.mrp_price;
  }
  if (f.gst_rate !== undefined && f.gst_rate !== next.gst) {
    add('gst_rate', 'GST', `${next.gst}%`, `${f.gst_rate}%`);
    next.gst = f.gst_rate;
  }
  if (f.pieces_per_set !== undefined && f.pieces_per_set !== next.pieces) {
    add('pieces_per_set', 'Pieces per set', String(next.pieces), String(f.pieces_per_set));
    next.pieces = f.pieces_per_set;
  }
  if (f.is_active !== undefined && f.is_active !== next.active) {
    add('is_active', 'Switched', next.active ? 'on' : 'off', f.is_active ? 'on' : 'off');
    next.active = f.is_active;
  }
  if (next.mrp < next.dp) return fail(`MRP ${rupees(next.mrp)} would be below DP ${rupees(next.dp)}.`);

  // Specs: merged on what is stored, so custom details and every spec the sheet does not name stay as they are.
  const before = flatSpecs(ex.specs);
  const merged: Record<string, string> = { ...before };
  let specsChanged = false;
  for (const [key, value] of Object.entries(f.specs ?? {})) {
    if (value === undefined || (before[key] ?? '') === value) continue;
    merged[key] = value;
    specsChanged = true;
    add(`specs.${key}`, specLabel(key), before[key] ?? null, value);
  }

  // Colours: only the ones the sheet names; every other colour, and every photo, is left alone.
  const touched: UpsertVariant[] = [];
  let heroId: string | null = null;
  let newHero: UpsertVariant | null = null;
  // Two new colours whose made-up SKUs come out the same ("Dark Walnut" / "Dark-Walnut") would overwrite each other (QA P1-18).
  const seen = new Set<string>();
  for (const v of sheet.variants) {
    const match = findColour(ex.variants, v);
    if (match) {
      const label = match.color_name;
      const row: UpsertVariant = {
        id: match.id,
        variant_sku: match.variant_sku,
        color_name: match.color_name,
        color_hex: match.color_hex,
        price_delta: Number(match.price_delta ?? 0),
        images: match.images,
        is_hero: match.is_hero,
        is_active: match.is_active,
      };
      let changed = false;
      if (v.color_name !== undefined && v.color_name !== match.color_name) {
        add(`${match.id}.name`, `${label}: name`, match.color_name, v.color_name);
        row.color_name = v.color_name;
        changed = true;
      }
      if (v.color_hex !== undefined && v.color_hex !== norm(match.color_hex).toUpperCase()) {
        add(`${match.id}.hex`, `${label}: swatch`, match.color_hex, v.color_hex);
        row.color_hex = v.color_hex;
        changed = true;
      }
      if (v.price_delta !== undefined && v.price_delta !== Number(match.price_delta ?? 0)) {
        add(`${match.id}.delta`, `${label}: price delta`, rupees(Number(match.price_delta ?? 0)), rupees(v.price_delta));
        row.price_delta = v.price_delta;
        changed = true;
      }
      if (v.is_hero === true && !match.is_hero) {
        add(`${match.id}.hero`, 'Main colour', null, label, { proposal: true });
        heroId = match.id;
        changed = true;
      } else if (v.is_hero === false && match.is_hero) {
        notes.push(`${label} stays the main colour: mark the new main colour "yes" instead.`);
      }
      if (changed) touched.push(row);
    } else {
      if (!v.color_name) return fail(`Row ${v.row}: a new colour needs a color_name.`);
      const sku = v.variant_sku ?? autoVariantSku(sheet.sku_code, v.color_name);
      if (!VARIANT_SKU_RE.test(sku)) return fail(`Row ${v.row}: colour code ${sku} is not valid. Enter it in the variant_sku column.`);
      const owner = taken.get(sku);
      if (owner && owner !== ex.id) return fail(`Colour code ${sku} is already used by another product.`);
      if (ex.variants.some((c) => c.variant_sku.toUpperCase() === sku)) return fail(`Colour code ${sku} already belongs to another colour of this product. Name that colour instead.`);
      if (seen.has(sku)) return fail(`Colour code ${sku} appears twice. Give each colour its own variant_sku.`);
      seen.add(sku);
      const delta = v.price_delta ?? 0;
      if (Math.min(next.dp, next.mrp) + delta <= 0) return fail(`${v.color_name}: the colour price change brings a price to zero or below.`);
      const row: UpsertVariant = { variant_sku: sku, color_name: v.color_name, color_hex: v.color_hex ?? null, price_delta: delta, images: [], is_hero: false, is_active: true };
      touched.push(row);
      add(`new.${sku}`, 'New colour', null, `${v.color_name} (no photo yet)`, { proposal: true });
      if (v.is_hero === true) newHero = row;
    }
  }
  if (newHero) {
    for (const t of touched) t.is_hero = t === newHero;
  } else if (heroId) {
    for (const t of touched) t.is_hero = t.id === heroId;
  }

  if (!changes.length) return { item: { ...base, name: next.name, kind: 'unchanged', changes, notes }, write: null };
  if (marginIsNegative(next.dp, next.mrp, next.gst) && (f.dp_price !== undefined || f.mrp_price !== undefined || f.gst_rate !== undefined)) notes.push('Check margin: DP + GST is above MRP.');

  const prevOos = outOfStockVariantIds(ex.specs);
  const clearedFromOos = isOutOfStock(before.availability) && f.specs?.availability !== undefined && !isOutOfStock(f.specs.availability);
  const nextSpecs: Record<string, unknown> = specsChanged
    ? { ...merged, ...(prevOos.length && !clearedFromOos ? { [OUT_OF_STOCK_VARIANTS_KEY]: prevOos } : {}) }
    : (ex.specs ?? {});
  const product: UpsertProduct = {
    id: ex.id,
    sku_code: ex.sku_code,
    name: next.name,
    brand: next.brand,
    sub_brand: next.sub_brand,
    categories: next.categories,
    tags: next.tags,
    description: next.description,
    specs: nextSpecs,
    manufacturer_info: next.manufacturer_info,
    dp_price: next.dp,
    mrp_price: next.mrp,
    gst_rate: next.gst,
    pieces_per_set: next.pieces,
    is_active: next.active,
    variants: touched,
  };
  return { item: { ...base, name: next.name, kind: 'update', changes, notes }, write: { kind: 'upsert', product } };
}

/* ---- a live product, changed by Digital Marketing: a change request, never a write ---- */

function planRequest(sheet: SheetProduct, ex: ExistingProduct, base: Base, fail: Fail): PlanOutcome {
  const f = sheet.fields;
  const changes: FieldChange[] = [];
  const notes = [...base.notes];
  const proposed: ProposedChanges = {};
  const add = (key: string, label: string, before: string | null, after: string, opts: { long?: boolean; proposal?: boolean } = {}) => changes.push({ key, label, before, after, ...opts });

  if (f.name !== undefined && f.name !== ex.name) {
    proposed.name = f.name;
    add('name', 'Name', ex.name, f.name, { long: true });
  }
  if (f.brand !== undefined && f.brand !== ex.brand) {
    proposed.brand = f.brand;
    add('brand', 'Brand', formatBrandLabel(ex.brand), formatBrandLabel(f.brand));
  }
  if (f.categories !== undefined && !sameSet(f.categories, ex.categories)) {
    proposed.categories = f.categories;
    add('categories', 'Categories', ex.categories.join(', ') || null, f.categories.join(', '), { long: true });
  }
  if (f.tags !== undefined && !sameSet(f.tags, ex.tags)) {
    proposed.tags = f.tags;
    add('tags', 'Tags', ex.tags.join(', ') || null, f.tags.join(', '), { long: true });
  }
  if (f.description !== undefined && f.description !== norm(ex.description)) {
    proposed.description = f.description;
    add('description', 'Description', norm(ex.description) || null, f.description, { long: true });
  }
  const before = flatSpecs(ex.specs);
  const merged: Record<string, string> = { ...before };
  let specsChanged = false;
  for (const [key, value] of Object.entries(f.specs ?? {})) {
    if (value === undefined || (before[key] ?? '') === value) continue;
    merged[key] = value;
    specsChanged = true;
    add(`specs.${key}`, specLabel(key), before[key] ?? null, value);
  }
  if (specsChanged) proposed.specs = merged;

  // Prices are proposals: the live figures are never read for this person, so there is nothing to compare them with. MRP and DP
  // travel together, as on the change-request form.
  if ((f.dp_price === undefined) !== (f.mrp_price === undefined)) return fail('Fill both DP and MRP, or leave both blank.');
  if (f.dp_price !== undefined && f.mrp_price !== undefined) {
    if (f.mrp_price < f.dp_price) return fail('MRP should not be below DP.');
    proposed.dp_price = f.dp_price;
    proposed.mrp_price = f.mrp_price;
    add('dp_price', 'Proposed DP', null, rupees(f.dp_price), { proposal: true });
    add('mrp_price', 'Proposed MRP', null, rupees(f.mrp_price), { proposal: true });
  }
  if (f.gst_rate !== undefined) {
    proposed.gst_rate = f.gst_rate;
    add('gst_rate', 'Proposed GST', null, `${f.gst_rate}%`, { proposal: true });
  }

  const deltas: { variant_id: string; price_delta: number }[] = [];
  const colourNotes = new Set<string>();
  for (const v of sheet.variants) {
    const match = findColour(ex.variants, v);
    if (!match) {
      colourNotes.add(`New colour ${v.color_name ?? v.variant_sku ?? ''}`.trim() + ' is not added by a request. Add it on the product page.');
      continue;
    }
    if (v.price_delta !== undefined) {
      deltas.push({ variant_id: match.id, price_delta: v.price_delta });
      add(`${match.id}.delta`, `Proposed ${match.color_name} price delta`, null, rupees(v.price_delta), { proposal: true });
    }
    if ((v.color_name !== undefined && v.color_name !== match.color_name) || (v.color_hex !== undefined && v.color_hex !== norm(match.color_hex).toUpperCase()) || (v.is_hero === true && !match.is_hero)) {
      colourNotes.add('Colour names, swatches and the main colour are changed on the product page, not by a request.');
    }
  }
  if (deltas.length) proposed.variant_deltas = deltas;
  notes.push(...colourNotes);

  // Columns a change request cannot carry. Only said where the sheet differs from what is stored.
  const ignored: string[] = [];
  if (f.sub_brand !== undefined && f.sub_brand !== norm(ex.sub_brand)) ignored.push('sub-brand');
  if (f.pieces_per_set !== undefined && f.pieces_per_set !== ex.pieces_per_set) ignored.push('pieces per set');
  if (f.manufacturer_info !== undefined && ex.manufacturer_info !== null && f.manufacturer_info !== norm(ex.manufacturer_info)) ignored.push('manufacturer info');
  if (f.is_active !== undefined && f.is_active !== ex.is_active) ignored.push('the on / off switch');
  if (ignored.length) notes.push(`Not sent (a Manager changes ${ignored.join(', ')} on the product page).`);

  if (!Object.keys(proposed).length) return { item: { ...base, name: ex.name, kind: 'unchanged', changes, notes }, write: null };
  return { item: { ...base, name: f.name ?? ex.name, kind: 'request', changes, notes }, write: { kind: 'request', productId: ex.id, changes: proposed } };
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Showing a plan                                                                                                        */
/* ------------------------------------------------------------------------------------------------------------------ */

/** "DP ₹2,360 → ₹2,500 · MOQ — → 6 Nos"; a long value is named, not printed. Without a before value only the label is said. */
export function summariseChanges(item: Pick<PlanItem, 'kind' | 'changes'>): string {
  if (item.kind === 'new') {
    const colours = item.changes.find((c) => c.key === 'colours');
    const rest = item.changes.filter((c) => c.key !== 'colours').map((c) => `${c.label} ${c.after}`);
    return [colours ? `${colours.after} ${colours.after === '1' ? 'colour' : 'colours'}` : '', ...rest].filter(Boolean).join(' · ');
  }
  return item.changes
    .map((c) => {
      if (c.long) return c.label;
      if (c.proposal) return `${c.label} ${c.after}`;
      return `${c.label} ${c.before ?? '—'} → ${c.after}`;
    })
    .join(' · ');
}

export type PlanCounts = Record<PlanKind, number>;
export const emptyCounts = (): PlanCounts => ({ new: 0, update: 0, request: 0, unchanged: 0, error: 0 });
export function countPlan(items: Pick<PlanItem, 'kind'>[]): PlanCounts {
  const counts = emptyCounts();
  for (const i of items) counts[i.kind] += 1;
  return counts;
}

/* ------------------------------------------------------------------------------------------------------------------ */
/* Download: the current catalogue as a sheet                                                                            */
/* ------------------------------------------------------------------------------------------------------------------ */

/**
 * One row per active colour, with the product's own columns repeated on each (so a sorted or filtered sheet stays whole). A
 * `media` export has no price key at all: the keys of its rows are the price-free columns only, which assertPriceFree checks.
 */
export function exportRows(products: ExistingProduct[], access: BulkAccess): Record<string, string | number>[] {
  const out: Record<string, string | number>[] = [];
  for (const p of products) {
    const s = specsFromJson(p.specs);
    const head: Record<string, string | number> = {
      sku_code: p.sku_code,
      name: p.name,
      brand: formatBrandLabel(p.brand),
      sub_brand: norm(p.sub_brand),
      categories: p.categories.join(' | '),
      tags: p.tags.join(' | '),
      ...(access === 'full' ? { dp_price: Number(p.dp_price), mrp_price: Number(p.mrp_price), gst_rate: Number(p.gst_rate) } : {}),
      pieces_per_set: p.pieces_per_set,
      availability: s.availability,
      moq: s.moq,
      packing: s.packing,
      box_dimensions: s.box_dimensions,
      frame_material: s.frame_material,
      leg_base: s.leg_base,
      dimensions: s.dimensions,
      seat_height: s.seat_height,
      finish: s.finish,
      weight: s.weight,
      assembly: s.assembly,
      care: s.care,
      warranty: s.warranty,
      manufacturer: s.manufacturer,
      description: norm(p.description),
      manufacturer_info: norm(p.manufacturer_info),
      is_active: p.is_active ? 'yes' : 'no',
    };
    const colours = p.variants.filter((v) => v.is_active).sort((a, b) => Number(b.is_hero) - Number(a.is_hero) || a.variant_sku.localeCompare(b.variant_sku));
    if (!colours.length) out.push(head);
    for (const v of colours) {
      out.push({
        ...head,
        variant_sku: v.variant_sku,
        color_name: v.color_name,
        color_hex: norm(v.color_hex),
        ...(access === 'full' ? { price_delta: Number(v.price_delta ?? 0) } : {}),
        is_hero: v.is_hero ? 'yes' : 'no',
      });
    }
  }
  return out;
}
