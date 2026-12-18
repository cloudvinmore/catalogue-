/**
 * Updates product PRICES on the Supabase Cloud project from "IndfurnProducts 2026_catagorised.xlsx" (sheet "Total").
 *   npm run update:prices                          dry run (the default): reads, matches, prints the full price diff, writes nothing
 *   npm run update:prices -- --yes                 backs everything up, then writes dp_price / mrp_price (and drops the price-tbc tag)
 *   [--file <path>]            default: products/IndfurnProducts 2026_catagorised.xlsx, else ./IndfurnProducts 2026_catagorised.xlsx
 *   [--mode dp|mrp]            what the sheet's number is. dp (default): sheet = dp_price, MRP = DP x multiplier.
 *                              mrp: sheet = mrp_price, DP = MRP / multiplier. Rounded to 10 either way, like scripts/local-supabase/real-products.ts
 *   [--mrp-multiplier 1.65]    the DP -> MRP factor
 *   [--keep-mrp]               --mode dp only: keep the current mrp_price whenever it is already >= the new dp_price
 *   [--accept-review]          also apply the "brand mismatch / review needed" rows (never applied by default)
 *
 * The sheet has ONE number per product, so which of DP or MRP it is has to be decided by a person: the dry run prints what
 * the live prices say, but that is evidence, not proof.
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local and never prints a key.
 * Writes ONLY products.dp_price, products.mrp_price and (to drop 'price-tbc') products.tags. It never inserts, deletes, hides or
 * renames anything, and never touches product_variants, photos, banners, staff, dealers or orders.
 * --yes first saves every product row to .local-supabase/reset-backups/products-prices-before-<timestamp>.json (git-ignored),
 * then updates one product at a time, and reads everything back to prove nothing else moved.
 * The report of a dry run is saved to .local-supabase/price-update-dry-run.txt.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';

// ---------------------------------------------------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------------------------------------------------

type Brand = 'WESTLA' | 'WONDERWOOD' | 'GENERAL';
type Block = { brand: Brand; label: string; nameCol: number; priceCol: number; expected: number };

/** The four (name, price) column pairs of the Total sheet. Columns are 0-based: B=1, C=2, E=4, F=5, H=7, I=8, K=10, L=11. */
const BLOCKS: readonly Block[] = [
  { brand: 'WESTLA', label: 'VESLA (cols B-C)', nameCol: 1, priceCol: 2, expected: 63 },
  { brand: 'WONDERWOOD', label: 'Wonderwud (cols E-F)', nameCol: 4, priceCol: 5, expected: 74 },
  { brand: 'GENERAL', label: 'General, first list (cols H-I)', nameCol: 7, priceCol: 8, expected: 26 },
  { brand: 'GENERAL', label: 'General, second list (cols K-L)', nameCol: 10, priceCol: 11, expected: 24 },
];
const EXPECTED_ROWS = 187;
const EXPECTED_PRODUCTS = 198;
const SHEET = 'Total';
const DEFAULT_FILES = [path.join('products', 'IndfurnProducts 2026_catagorised.xlsx'), 'IndfurnProducts 2026_catagorised.xlsx'];
const BRAND_LABEL: Record<Brand, string> = { WESTLA: 'VESLA', WONDERWOOD: 'Wonderwud', GENERAL: 'General' };
const BRANDS: readonly Brand[] = ['WESTLA', 'WONDERWOOD', 'GENERAL'];

/** Header rows of the sheet that name a section. The section is only used to choose between two products with the same model name. */
const SECTIONS: Record<string, string> = {
  'CAFTERIA CHAIR': 'Cafeteria Chair',
  'CAFETERIA CHAIR': 'Cafeteria Chair',
  'OUTDOOR SET': 'Outdoor Set',
  'CENTRE TABLE': 'Centre Table',
  'COUNTER CHAIR': 'Counter Chair',
  'COUNTER CHAIRS': 'Counter Chair',
  'OFFICE CHAIR': 'Office Chair',
  'OFFICE CHAIRS': 'Office Chair',
  'UPHOLSTERED CHAIR': 'Upholstered Chair',
  'TABLE ONLY': 'Table',
  'LOUNGE CHAIR': 'Lounge Chair',
  'LOUNGE CHAIRS': 'Lounge Chair',
};
/** Header rows that carry no section (brand titles and sub-lists). */
const QUIET_HEADERS = new Set(['VESLA', 'WESTLA', 'WONDER WOOD', 'WONDERWOOD', 'MAYURI', 'OTHERS', 'GENERAL']);

/** Spellings in the sheet -> the spelling used by the products in Cloud. Each use is printed in the report. */
const ALIASES: Record<string, string> = {
  MELONI: 'MELANI',
  VINEER: 'VENEER',
  SNANLY: 'STANLY',
  VANILA: 'VANILLA',
  STOCKVILLE: 'STOCKVILLA',
  VALENZIA: 'VELENZIA',
  ECLIPS: 'ECLIPSE',
  PINNACLE: 'PINNECLE',
  BEKKE: 'BEKKA',
  EVANS: 'EVENS',
  SUTTON: 'SUTTEN',
  C0: 'CO',
};
/** Words that name the kind of product, not the model. Compared with and without them. */
const FILLER = new Set(['CHAIR', 'CHAIRS', 'TABLE', 'TABLES', 'SET', 'CENTRE', 'CENTER']);

const DEFAULT_MULTIPLIER = 1.65;
const NEAR = 0.02;

// ---------------------------------------------------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
type Options = { execute: boolean; file: string; mode: 'dp' | 'mrp'; multiplier: number; keepMrp: boolean; acceptReview: boolean };
type SheetRow = { block: Block; cell: string; raw: string; price: number; section: string | null };
type Prod = {
  id: string;
  sku: string;
  name: string;
  brand: Brand;
  categories: string[];
  dp: number;
  mrp: number;
  tags: string[];
  active: boolean;
  status: string;
  updatedAt: string;
  createdAt: string;
  raw: Row;
};
type Method = 'exact' | 'model' | 'alias' | 'partial';
type Outcome =
  | { kind: 'match'; method: Method; prod: Prod; note: string }
  | { kind: 'review'; why: string; prod: Prod; note: string }
  | { kind: 'ambiguous'; prods: Prod[]; note: string }
  | { kind: 'unmatched'; hint: string };
type Matched = { row: SheetRow; out: Outcome };
type Change = { prod: Prod; excel: number; newDp: number; newMrp: number; newTags: string[] | null; rows: Matched[]; changed: boolean };

// ---------------------------------------------------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------------------------------------------------

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());
const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const round2 = (n: number) => Math.round(n * 100) / 100;
const roundTen = (n: number) => Math.round(n / 10) * 10;
const inr = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}~` : s);
const pct = (from: number, to: number) => (from > 0 ? `${to >= from ? '+' : ''}${(((to - from) / from) * 100).toFixed(1)}%` : 'n/a');
const median = (xs: number[]) => {
  if (!xs.length) return NaN;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

function table(head: string[], rows: string[][], right: readonly number[] = []): string[] {
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const cell = (c: string, i: number) => (right.includes(i) ? c.padStart(width[i]) : c.padEnd(width[i]));
  const line = (r: readonly string[]) => r.map(cell).join('  ').trimEnd();
  return [line(head), width.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)];
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length];
}

const fingerprint = (rows: Row[]) =>
  createHash('sha256')
    .update(rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a], [b]) => a.localeCompare(b))))).sort().join('\n'))
    .digest('hex');

function fail(what: string, error: { message?: string; code?: string } | null): never {
  throw new Error(`${what}: ${error?.message || error?.code || 'request failed'}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Reading the Total sheet
// ---------------------------------------------------------------------------------------------------------------------

function readSheet(file: string) {
  const out = { rows: [] as SheetRow[], errors: [] as string[], warnings: [] as string[], headers: [] as string[], counts: BLOCKS.map(() => 0) };
  const ws = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: false }).Sheets[SHEET];
  if (!ws) {
    out.errors.push(`The workbook has no sheet called "${SHEET}".`);
    return out;
  }
  const grid = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null });
  const at = (r: number, c: number) => (grid[r] ?? [])[c] ?? null;

  // The brand of each block comes from where it sits, so a moved column must stop the run, not shift prices to another brand.
  const expectTitle = (c: number, needle: string, label: string) => {
    if (!text(at(1, c)).toLowerCase().includes(needle)) out.errors.push(`Cell ${XLSX.utils.encode_cell({ r: 1, c })} should read "${label}" but reads "${text(at(1, c))}". The sheet layout changed: nothing was matched.`);
  };
  expectTitle(1, 'vesla', 'Vesla');
  expectTitle(4, 'wonder', 'Wonder WOOD');
  if (out.errors.length) return out;

  BLOCKS.forEach((block, bi) => {
    let section: string | null = null;
    for (let r = 0; r < grid.length; r++) {
      const cell = XLSX.utils.encode_cell({ r, c: block.nameCol });
      const raw = text(at(r, block.nameCol));
      const priceCell = at(r, block.priceCol);
      const priceText = text(priceCell);
      if (!raw && !priceText) continue;
      if (!raw) {
        out.errors.push(`${XLSX.utils.encode_cell({ r, c: block.priceCol })}: a price (${priceText}) with no name beside it.`);
        continue;
      }
      if (!priceText) {
        const head = raw.toUpperCase();
        if (SECTIONS[head]) section = SECTIONS[head];
        else if (!QUIET_HEADERS.has(head)) {
          section = null;
          out.warnings.push(`${cell}: header row "${raw}" is not a known section; the section is unknown below it.`);
        }
        out.headers.push(`${cell} ${raw}`);
        continue;
      }
      const value = typeof priceCell === 'number' ? priceCell : Number(priceText.replace(/[\s,₹]/g, '').replace(/\/-$/, ''));
      if (!Number.isFinite(value) || value <= 0) {
        out.errors.push(`${XLSX.utils.encode_cell({ r, c: block.priceCol })}: "${priceText}" (for ${raw}) is not a price above 0.`);
        continue;
      }
      out.rows.push({ block, cell, raw, price: round2(value), section });
      out.counts[bi]++;
    }
    if (out.counts[bi] !== block.expected) out.warnings.push(`${block.label}: ${out.counts[bi]} priced rows read, ${block.expected} expected.`);
  });
  if (out.rows.length !== EXPECTED_ROWS) out.warnings.push(`${out.rows.length} priced rows read in total, ${EXPECTED_ROWS} expected.`);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Names -> comparable keys
// ---------------------------------------------------------------------------------------------------------------------

/** Upper-case alphanumeric words of a sheet name, with known spelling fixes applied (and listed). */
function tokenize(raw: string) {
  const base = raw.toUpperCase().replace(/\([^)]*\)/g, ' ').replace(/#/g, '').replace(/[^A-Z0-9]+/g, ' ').trim();
  const aliases: string[] = [];
  const tokens = base
    .split(' ')
    .filter((t) => t && t !== 'SKU')
    .map((t) => {
      const fixed = ALIASES[t];
      if (!fixed) return t;
      aliases.push(`${t}->${fixed}`);
      return fixed;
    });
  return { tokens, aliases };
}

type Cand = { key: string; dropped: boolean };

/**
 * Keys to try for one sheet name, best first: the whole name, then the name without kind words (chair, table, set), then the same
 * with trailing words (supplier codes, colours) dropped one at a time. More meaningful words come first, so "GETA TABLE 80" is
 * tried as geta80 before geta, and "BORA ARM -WINNY" as boraarm before bora.
 */
function candidates(tokens: string[]): Cand[] {
  const lean = tokens.filter((t) => !FILLER.has(t));
  const found = new Map<string, { dropped: boolean; words: number; len: number }>();
  for (const list of [tokens, lean]) {
    for (let k = list.length; k >= 1; k--) {
      const part = list.slice(0, k);
      const key = part.join('').toLowerCase();
      const dropped = k < list.length;
      if (!key || (dropped && key.length < 3) || found.has(key)) continue;
      found.set(key, { dropped, words: part.filter((t) => !FILLER.has(t)).length, len: part.length });
    }
  }
  return [...found.entries()]
    .sort((a, b) => b[1].words - a[1].words || b[1].len - a[1].len)
    .map(([key, v]) => ({ key, dropped: v.dropped }));
}

const words = (s: string) => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
const withoutFiller = (s: string) => words(s).filter((w) => !FILLER.has(w)).join('');

function nameWithoutCategory(name: string, categories: string[]): string {
  let out = name;
  for (const c of categories) out = out.replace(new RegExp(c.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), ' ');
  return out.replace(/\s+/g, ' ').trim();
}

type Index = { prods: Prod[]; exact: Map<string, Prod[]>; loose: Map<string, Prod[]>; tokenLists: Map<Prod, string[][]> };

function buildIndex(prods: Prod[]): Index {
  const index: Index = { prods, exact: new Map(), loose: new Map(), tokenLists: new Map() };
  const add = (map: Map<string, Prod[]>, key: string, p: Prod) => {
    if (!key) return;
    const list = map.get(key) ?? [];
    if (!list.includes(p)) list.push(p);
    map.set(key, list);
  };
  for (const p of prods) {
    const slug = p.sku.split('-').slice(2).join('-');
    const model = nameWithoutCategory(p.name, p.categories);
    for (const s of [slug, p.name, p.sku, model]) add(index.exact, squash(s), p);
    for (const s of [slug, model, p.name]) add(index.loose, withoutFiller(s).toLowerCase(), p);
    index.tokenLists.set(p, [words(slug), words(model)].filter((l) => l.length));
  }
  return index;
}

const inSection = (section: string) => (p: Prod) => p.categories.some((c) => c.trim().toLowerCase() === section.toLowerCase());

type Found = { type: 'hit'; prod: Prod; cand: Cand } | { type: 'ambiguous'; prods: Prod[] } | null;

/** The first key (best first) that names a product. Two products with the same model name are told apart by the sheet's section. */
function lookup(index: Index, cands: Cand[], section: string | null): Found {
  for (const cand of cands) {
    for (const map of [index.exact, index.loose]) {
      const hits = map.get(cand.key) ?? [];
      if (!hits.length) continue;
      if (hits.length === 1) return { type: 'hit', prod: hits[0], cand };
      const narrowed = section ? hits.filter(inSection(section)) : hits;
      if (narrowed.length === 1) return { type: 'hit', prod: narrowed[0], cand };
      return { type: 'ambiguous', prods: narrowed.length ? narrowed : hits };
    }
  }
  return null;
}

/** The sheet's name is the beginning of a longer product name ("EMIN" -> Emin Coffee Table Set). Whole words only, so ARC never reaches ARCADIA. */
function prefixLookup(index: Index, tokens: string[], section: string | null): Found {
  const lead = tokens.filter((t) => !FILLER.has(t) && !/\d/.test(t));
  if (!lead.length || lead.join('').length < 3) return null;
  const hits = index.prods.filter((p) => (index.tokenLists.get(p) ?? []).some((list) => list.length >= lead.length && lead.every((w, i) => list[i] === w)));
  if (!hits.length) return null;
  const narrowed = hits.length > 1 && section ? hits.filter(inSection(section)) : hits;
  if (narrowed.length === 1) return { type: 'hit', prod: narrowed[0], cand: { key: lead.join('').toLowerCase(), dropped: false } };
  return { type: 'ambiguous', prods: narrowed.length ? narrowed : hits };
}

/** One letter wrong, in a name of 5+ characters. Never applied by itself: it goes to review. */
function fuzzy(prods: Prod[], tokens: string[], maxDistance: number): { prod: Prod; distance: number }[] {
  const lean = tokens.filter((t) => !FILLER.has(t));
  const keys = [...new Set([lean.join('').toLowerCase(), lean.filter((t) => !/\d/.test(t)).join('').toLowerCase()])].filter((k) => k.length >= 5);
  const best = new Map<Prod, number>();
  for (const p of prods) {
    const slug = p.sku.split('-').slice(2).join('-');
    const model = nameWithoutCategory(p.name, p.categories);
    for (const target of new Set([squash(slug), squash(model), withoutFiller(slug).toLowerCase(), withoutFiller(model).toLowerCase()])) {
      if (target.length < 5) continue;
      for (const k of keys) {
        const d = levenshtein(k, target);
        if (d <= maxDistance && d < (best.get(p) ?? 99)) best.set(p, d);
      }
    }
  }
  return [...best.entries()].map(([prod, distance]) => ({ prod, distance })).sort((a, b) => a.distance - b.distance);
}

const sku = (p: Prod) => `${p.sku} (${BRAND_LABEL[p.brand]}: ${p.name})`;

function matchRow(row: SheetRow, indexes: Map<Brand, Index>): Outcome {
  const { tokens, aliases } = tokenize(row.raw);
  if (!tokens.length) return { kind: 'unmatched', hint: 'the name has no letters or digits' };
  const cands = candidates(tokens);
  const own = indexes.get(row.block.brand) as Index;
  const note = aliases.length ? `spelling fixed: ${aliases.join(', ')}` : '';

  const first = lookup(own, cands, row.section);
  if (first?.type === 'ambiguous') return { kind: 'ambiguous', prods: first.prods, note: `own brand, several products carry this name: ${first.prods.map((p) => p.sku).join(', ')}` };
  if (first?.type === 'hit') {
    const aliased = aliases.some((a) => first.cand.key.includes((a.split('->')[1] ?? '').toLowerCase()));
    const method: Method = aliased ? 'alias' : first.cand.dropped ? 'model' : 'exact';
    const elsewhere = row.section && !inSection(row.section)(first.prod) ? `sheet section "${row.section}", product category "${first.prod.categories.join(', ')}"` : '';
    return { kind: 'match', method, prod: first.prod, note: [note, elsewhere].filter(Boolean).join('; ') };
  }
  const partial = prefixLookup(own, tokens, row.section);
  if (partial?.type === 'ambiguous') return { kind: 'ambiguous', prods: partial.prods, note: `own brand, the start of several names: ${partial.prods.map((p) => p.sku).join(', ')}` };
  if (partial?.type === 'hit') return { kind: 'match', method: 'partial', prod: partial.prod, note: [note, `sheet name is the start of "${partial.prod.name}"`].filter(Boolean).join('; ') };

  // Another brand carries this name: the product may have moved between lists, so a person decides.
  const others = BRANDS.filter((b) => b !== row.block.brand);
  const cross = new Map<string, Prod>();
  for (const b of others) {
    const idx = indexes.get(b) as Index;
    for (const f of [lookup(idx, cands, null), prefixLookup(idx, tokens, null)]) {
      if (f?.type === 'hit') cross.set(f.prod.id, f.prod);
      else if (f?.type === 'ambiguous') for (const p of f.prods) cross.set(p.id, p);
    }
  }
  if (cross.size === 1) {
    const prod = [...cross.values()][0];
    return { kind: 'review', why: `Brand mismatch: listed under ${BRAND_LABEL[row.block.brand]}, found under ${BRAND_LABEL[prod.brand]}`, prod, note };
  }
  if (cross.size > 1) return { kind: 'ambiguous', prods: [...cross.values()], note: `not in ${BRAND_LABEL[row.block.brand]}; several other products carry this name: ${[...cross.values()].map((p) => p.sku).join(', ')}` };

  const near = fuzzy(own.prods, tokens, 1);
  if (near.length === 1) return { kind: 'review', why: `Spelling is one letter off a ${BRAND_LABEL[row.block.brand]} product`, prod: near[0].prod, note };
  const nearOther = fuzzy(others.flatMap((b) => (indexes.get(b) as Index).prods), tokens, 1);
  if (nearOther.length === 1) return { kind: 'review', why: `Brand mismatch and one letter off: listed under ${BRAND_LABEL[row.block.brand]}, closest is under ${BRAND_LABEL[nearOther[0].prod.brand]}`, prod: nearOther[0].prod, note };

  const closest = fuzzy([...indexes.values()].flatMap((i) => i.prods), tokens, 2).slice(0, 3);
  return { kind: 'unmatched', hint: closest.length ? `closest in Cloud: ${closest.map((c) => sku(c.prod)).join('; ')}` : 'nothing in Cloud is close' };
}

// ---------------------------------------------------------------------------------------------------------------------
// Prices
// ---------------------------------------------------------------------------------------------------------------------

function newPrices(prod: Prod, excel: number, o: Options): { dp: number; mrp: number } {
  if (o.mode === 'dp') {
    const dp = round2(excel);
    return { dp, mrp: o.keepMrp && prod.mrp >= dp ? prod.mrp : roundTen(dp * o.multiplier) };
  }
  const mrp = round2(excel);
  return { dp: roundTen(mrp / o.multiplier), mrp };
}

function diagnose(pairs: { e: number; dp: number; mrp: number }[]) {
  const near = (a: number, b: number) => b > 0 && Math.abs(a - b) / b <= NEAR;
  return {
    n: pairs.length,
    nearDp: pairs.filter((p) => near(p.e, p.dp)).length,
    nearMrp: pairs.filter((p) => near(p.e, p.mrp)).length,
    below: pairs.filter((p) => p.e < p.dp && !near(p.e, p.dp)).length,
    between: pairs.filter((p) => p.e > p.dp && p.e < p.mrp && !near(p.e, p.dp) && !near(p.e, p.mrp)).length,
    above: pairs.filter((p) => p.e > p.mrp && !near(p.e, p.mrp)).length,
    medianOfDp: median(pairs.map((p) => p.e / p.dp)),
    medianOfMrp: median(pairs.map((p) => p.e / p.mrp)),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Cloud
// ---------------------------------------------------------------------------------------------------------------------

config({ path: '.env.local', quiet: true });

function connect() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  const host = new URL(url).host;
  if (!host.endsWith('.supabase.co')) throw new Error(`.env.local points at ${host}, which is not a Supabase Cloud project. Nothing was touched.`);
  return { db: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }), host };
}
type Db = ReturnType<typeof connect>['db'];

async function readAll(db: Db, table: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await db.from(table).select('*').order('id').range(rows.length, rows.length + 999);
    if (error) fail(`Reading ${table}`, error);
    if (!data.length) return rows;
    rows.push(...(data as Row[]));
  }
}

function toProd(r: Row): Prod {
  const brand = String(r.brand) as Brand;
  if (!BRANDS.includes(brand)) throw new Error(`Product ${String(r.sku_code)} has the brand "${String(r.brand)}", which this script does not know. Nothing was touched.`);
  const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : []);
  return {
    id: String(r.id),
    sku: String(r.sku_code),
    name: String(r.name),
    brand,
    categories: list(r.categories),
    dp: Number(r.dp_price),
    mrp: Number(r.mrp_price),
    tags: list(r.tags),
    active: r.is_active === true,
    status: String(r.publish_status ?? ''),
    updatedAt: String(r.updated_at ?? ''),
    createdAt: String(r.created_at ?? ''),
    raw: r,
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------------------------------------------------

function analyse(rows: SheetRow[], prods: Prod[], o: Options) {
  const indexes = new Map<Brand, Index>(BRANDS.map((b) => [b, buildIndex(prods.filter((p) => p.brand === b))]));
  const matched: Matched[] = rows.map((row) => ({ row, out: matchRow(row, indexes) }));

  const applicable = matched.filter((m) => m.out.kind === 'match' || (o.acceptReview && m.out.kind === 'review'));
  const groups = new Map<string, Matched[]>();
  for (const m of applicable) {
    const prod = (m.out as { prod: Prod }).prod;
    groups.set(prod.id, [...(groups.get(prod.id) ?? []), m]);
  }

  const conflicts: { prod: Prod; rows: Matched[] }[] = [];
  const duplicates: { prod: Prod; rows: Matched[]; price: number }[] = [];
  const changes: Change[] = [];
  for (const list of groups.values()) {
    const prod = (list[0].out as { prod: Prod }).prod;
    const prices = [...new Set(list.map((m) => m.row.price))];
    if (prices.length > 1) {
      conflicts.push({ prod, rows: list });
      continue;
    }
    if (list.length > 1) duplicates.push({ prod, rows: list, price: prices[0] });
    const next = newPrices(prod, prices[0], o);
    const newTags = prod.tags.includes('price-tbc') ? prod.tags.filter((t) => t !== 'price-tbc') : null;
    changes.push({ prod, excel: prices[0], newDp: next.dp, newMrp: next.mrp, newTags, rows: list, changed: !same(next.dp, prod.dp) || !same(next.mrp, prod.mrp) || newTags !== null });
  }
  const bySku = (a: { prod: Prod }, b: { prod: Prod }) => a.prod.brand.localeCompare(b.prod.brand) || a.prod.sku.localeCompare(b.prod.sku);
  changes.sort(bySku);
  conflicts.sort(bySku);
  duplicates.sort(bySku);

  const invalid = changes.filter((c) => !(c.newDp > 0) || !(c.newMrp >= c.newDp) || !Number.isFinite(c.newDp) || !Number.isFinite(c.newMrp));
  const touched = new Set([...groups.keys()]);
  const reviewTargets = new Map<string, Matched[]>();
  for (const m of matched) if (m.out.kind === 'review') reviewTargets.set(m.out.prod.id, [...(reviewTargets.get(m.out.prod.id) ?? []), m]);
  return { matched, changes, conflicts, duplicates, invalid, touched, reviewTargets };
}
type Analysis = ReturnType<typeof analyse>;

// ---------------------------------------------------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------------------------------------------------

function buildReport(o: Options, host: string, sheet: ReturnType<typeof readSheet>, prods: Prod[], variants: Row[], a: Analysis): string[] {
  const L: string[] = [];
  const say = (s = '') => void L.push(s);
  const own = a.matched.filter((m) => m.out.kind === 'match') as (Matched & { out: Extract<Outcome, { kind: 'match' }> })[];
  const reviews = a.matched.filter((m) => m.out.kind === 'review') as (Matched & { out: Extract<Outcome, { kind: 'review' }> })[];
  const ambiguous = a.matched.filter((m) => m.out.kind === 'ambiguous') as (Matched & { out: Extract<Outcome, { kind: 'ambiguous' }> })[];
  const unmatched = a.matched.filter((m) => m.out.kind === 'unmatched') as (Matched & { out: Extract<Outcome, { kind: 'unmatched' }> })[];
  const methodCount = (m: Method) => own.filter((x) => x.out.method === m).length;
  const toChange = a.changes.filter((c) => c.changed);
  const unchanged = a.changes.filter((c) => !c.changed);
  const nonzeroDeltas = variants.filter((v) => Number(v.price_delta) !== 0).length;
  const cloudLeft = prods.filter((p) => !a.touched.has(p.id));

  say(`Project: ${host}`);
  say(`Sheet:   ${path.relative(process.cwd(), o.file)}  (sheet "${SHEET}")`);
  say(`Mode:    ${o.mode === 'dp' ? `sheet number = DP, MRP = DP x ${o.multiplier}${o.keepMrp ? ' (current MRP kept when it is already >= the new DP)' : ''}` : `sheet number = MRP, DP = MRP / ${o.multiplier}`}, rounded to 10`);
  say(`Run:     ${o.execute ? 'WRITE PRICES (--yes)' : 'dry run. Nothing is written.'}${o.acceptReview ? '  [--accept-review: review rows are included]' : ''}`);

  say('\nSUMMARY');
  say(`  Priced rows read from the sheet ........ ${sheet.rows.length} of ${EXPECTED_ROWS} expected (${BLOCKS.map((b, i) => `${b.label.split(' (')[0]} ${sheet.counts[i]}`).join(', ')})`);
  say(`  Matched in their own brand ............. ${own.length}   exact name ${methodCount('exact')}, model name (supplier code removed) ${methodCount('model')}, spelling fixed ${methodCount('alias')}, start of a longer name ${methodCount('partial')}`);
  say(`  Brand mismatch / review needed ......... ${reviews.length}   ${o.acceptReview ? 'applied (--accept-review)' : 'NOT applied'}`);
  say(`  Ambiguous (several products fit) ....... ${ambiguous.length}   not applied`);
  say(`  Unmatched Excel rows ................... ${unmatched.length}`);
  say(`  Check: ${own.length} + ${reviews.length} + ${ambiguous.length} + ${unmatched.length} = ${own.length + reviews.length + ambiguous.length + unmatched.length} (sheet rows ${sheet.rows.length})`);
  say(`  Duplicate rows folded (same price) ..... ${a.duplicates.length} product(s), ${a.duplicates.reduce((n, d) => n + d.rows.length - 1, 0)} extra row(s)`);
  say(`  CONFLICTS (different prices) ........... ${a.conflicts.length} product(s): NOT applied`);
  say(`  Products whose price changes ........... ${toChange.length}`);
  say(`  Products already at the new price ...... ${unchanged.length}`);
  say(`  Cloud products without a sheet price ... ${cloudLeft.length} of ${prods.length}${prods.length !== EXPECTED_PRODUCTS ? `   (expected ${EXPECTED_PRODUCTS}: ${prods.length - EXPECTED_PRODUCTS > 0 ? `${prods.length - EXPECTED_PRODUCTS} more than that` : 'fewer than that'})` : ''}`);
  say(`  Colours with a price difference ........ ${nonzeroDeltas} of ${variants.length} (product_variants.price_delta; the script never touches variants)`);
  say(`  Invalid new prices (need DP > 0, MRP >= DP): ${a.invalid.length}`);

  if (sheet.warnings.length) {
    say('\nWARNINGS');
    for (const w of sheet.warnings) say(`  - ${w}`);
  }
  if (sheet.headers.length) say(`\n(${sheet.headers.length} header / category rows ignored: ${sheet.headers.map((h) => h.split(' ').slice(1).join(' ')).join(', ')})`);

  // DP or MRP?
  say('\nIS THE SHEET DP OR MRP?');
  const pairs = a.changes.filter((c) => c.rows.every((r) => r.out.kind === 'match')).map((c) => ({ e: c.excel, dp: c.prod.dp, mrp: c.prod.mrp, brand: c.prod.brand, sku: c.prod.sku }));
  const general = pairs.filter((p) => p.brand === 'GENERAL');
  const verdictOn = general.length >= 5 ? general : pairs;
  const d = diagnose(verdictOn);
  const g = diagnose(general);
  const all = diagnose(pairs);
  const line = (label: string, x: ReturnType<typeof diagnose>) =>
    say(`  ${label.padEnd(24)} n=${String(x.n).padStart(3)}  within ${NEAR * 100}% of DP: ${String(x.nearDp).padStart(3)}  of MRP: ${String(x.nearMrp).padStart(3)}  below DP: ${String(x.below).padStart(3)}  between: ${String(x.between).padStart(3)}  above MRP: ${String(x.above).padStart(3)}  median sheet/DP ${x.medianOfDp.toFixed(2)}  sheet/MRP ${x.medianOfMrp.toFixed(2)}`);
  line('General products', g);
  line('VESLA products', diagnose(pairs.filter((p) => p.brand === 'WESTLA')));
  line('Wonderwud products', diagnose(pairs.filter((p) => p.brand === 'WONDERWOOD')));
  line('All matched products', all);
  const named = ['KELLY', 'ALEXA', 'DAISY', 'ZENITH', 'BISTRO', 'STANLY'].map((n) => general.find((p) => p.sku === `GN-CAF-${n}`)).filter((p): p is NonNullable<typeof p> => Boolean(p));
  if (named.length) {
    say('  Named General products (live Cloud price vs the sheet):');
    for (const l of table(['SKU', 'Sheet', 'Cloud DP', 'Cloud MRP', 'Sheet / DP', 'Sheet / MRP'], named.map((p) => [p.sku, inr(p.e), inr(p.dp), inr(p.mrp), (p.e / p.dp).toFixed(2), (p.e / p.mrp).toFixed(2)]), [1, 2, 3, 4, 5])) say(`    ${l}`);
  }
  const share = (n: number) => (verdictOn.length ? n / verdictOn.length : 0);
  if (!d.n) say('  VERDICT: no matched products to compare.');
  else if (share(d.nearDp) >= 0.6 && d.nearDp > d.nearMrp) say(`  VERDICT: DP. ${d.nearDp} of ${d.n} sheet numbers sit within ${NEAR * 100}% of the live dp_price. Use --mode dp.`);
  else if (share(d.nearMrp) >= 0.6 && d.nearMrp > d.nearDp) say(`  VERDICT: MRP. ${d.nearMrp} of ${d.n} sheet numbers sit within ${NEAR * 100}% of the live mrp_price. Use --mode mrp.`);
  else {
    say(`  VERDICT: INCONCLUSIVE. The sheet matches NEITHER the live DP (${d.nearDp} of ${d.n}) NOR the live MRP (${d.nearMrp} of ${d.n}).`);
    say(`  The sheet numbers are lower than the live DP for ${d.below} of ${d.n}, typically ${(d.medianOfDp * 100).toFixed(0)}% of it, so the live prices do not come from this sheet`);
    say('  and cannot tell you which one the sheet is. Decide with the person who wrote it, then pass --mode dp or --mode mrp.');
  }

  // Full diff
  say(`\nPRICE DIFF (${a.changes.length} products, ${toChange.length} change)`);
  const head = ['SKU', 'Name', 'Brand', 'Sheet', 'Old DP', 'New DP', 'Old MRP', 'New MRP', 'DP chg', 'Match', 'Sheet row'];
  const diffRows = a.changes.map((c) => {
    const m = c.rows[0];
    const method = m.out.kind === 'match' ? m.out.method : 'review';
    return [
      c.prod.sku, clip(c.prod.name, 34), BRAND_LABEL[c.prod.brand], inr(c.excel), inr(c.prod.dp), inr(c.newDp), inr(c.prod.mrp), inr(c.newMrp),
      c.changed ? pct(c.prod.dp, c.newDp) : 'same', method, `${m.row.cell} ${clip(m.row.raw, 24)}`,
    ];
  });
  for (const l of table(head, diffRows, [3, 4, 5, 6, 7, 8])) say(`  ${l}`);
  const tagged = a.changes.filter((c) => c.newTags);
  if (tagged.length) say(`  'price-tbc' tag removed from: ${tagged.map((c) => c.prod.sku).join(', ')}`);

  // Methods other than a plain name
  const odd = own.filter((m) => m.out.method !== 'exact' || m.out.note);
  if (odd.length) {
    say('\nMATCHES THAT WERE NOT A PLAIN NAME (check these by eye)');
    for (const l of table(['Sheet row', 'Sheet name', 'Brand list', 'Method', '-> Cloud product', 'Note'], odd.map((m) => [m.row.cell, clip(m.row.raw, 26), BRAND_LABEL[m.row.block.brand], m.out.method, sku(m.out.prod), m.out.note]))) say(`  ${l}`);
  }

  // Review
  say(`\nBRAND MISMATCH / REVIEW NEEDED (${reviews.length}) ${o.acceptReview ? '- applied because of --accept-review' : '- NOT applied. Run with --accept-review to include them after checking'}`);
  if (!reviews.length) say('  none');
  else {
    for (const l of table(['Sheet row', 'Sheet name', 'Listed under', 'Sheet', '-> Cloud product', 'Live DP', 'Live MRP', 'Why'], reviews.map((m) => [m.row.cell, clip(m.row.raw, 26), BRAND_LABEL[m.row.block.brand], inr(m.row.price), sku(m.out.prod), inr(m.out.prod.dp), inr(m.out.prod.mrp), m.out.why]), [3, 5, 6])) say(`  ${l}`);
    for (const m of reviews) {
      const other = own.filter((x) => x.out.prod.id === m.out.prod.id);
      if (other.length) say(`  note: ${m.out.prod.sku} is also priced by ${other.map((x) => `${x.row.cell} "${x.row.raw}" = ${inr(x.row.price)}`).join(', ')}${other.every((x) => x.row.price === m.row.price) ? ' (same price)' : ' (DIFFERENT price)'}`);
    }
  }

  say(`\nCONFLICTS: one product, two different prices in the sheet (${a.conflicts.length}) - NOT applied`);
  if (!a.conflicts.length) say('  none');
  for (const c of a.conflicts) say(`  ${sku(c.prod)}  <-  ${c.rows.map((m) => `${m.row.cell} "${m.row.raw}" = ${inr(m.row.price)}`).join('  vs  ')}`);

  say(`\nDUPLICATES FOLDED: two sheet rows, one product, the same price (${a.duplicates.length})`);
  if (!a.duplicates.length) say('  none');
  for (const x of a.duplicates) say(`  ${sku(x.prod)} = ${inr(x.price)}  <-  ${x.rows.map((m) => `${m.row.cell} "${m.row.raw}"`).join(' + ')}`);

  if (ambiguous.length) {
    say(`\nAMBIGUOUS (${ambiguous.length}) - NOT applied`);
    for (const m of ambiguous) say(`  ${m.row.cell} "${m.row.raw}" = ${inr(m.row.price)} (${BRAND_LABEL[m.row.block.brand]})  ${m.out.note}`);
  }

  say(`\nUNMATCHED EXCEL ROWS (${unmatched.length}) - no Cloud product, nothing is written for them`);
  if (!unmatched.length) say('  none');
  else for (const l of table(['Sheet row', 'Sheet name', 'Listed under', 'Sheet', 'Section', 'Hint'], unmatched.map((m) => [m.row.cell, m.row.raw, BRAND_LABEL[m.row.block.brand], inr(m.row.price), m.row.section ?? '-', m.out.hint]), [3])) say(`  ${l}`);

  say(`\nUNMATCHED CLOUD PRODUCTS (${cloudLeft.length} of ${prods.length}) - no sheet price, left exactly as they are`);
  if (!cloudLeft.length) say('  none');
  else {
    const rows = cloudLeft
      .sort((x, y) => x.brand.localeCompare(y.brand) || x.sku.localeCompare(y.sku))
      .map((p) => [p.sku, clip(p.name, 40), BRAND_LABEL[p.brand], p.categories.join(', '), inr(p.dp), inr(p.mrp), `${p.status}${p.active ? '' : ' / off'}`, a.reviewTargets.has(p.id) ? `review: ${(a.reviewTargets.get(p.id) ?? []).map((m) => `${m.row.cell} ${m.row.raw}`).join(', ')}` : '']);
    for (const l of table(['SKU', 'Name', 'Brand', 'Category', 'DP', 'MRP', 'Status', ''], rows, [4, 5])) say(`  ${l}`);
  }

  say('\nSAFETY');
  say(`  Products in Cloud: ${prods.length}. This script inserts, deletes, hides and renames nothing; it writes dp_price, mrp_price and (to drop price-tbc) tags, only.`);
  say(`  product_variants, photos, specs, availability, categories, SKUs, banners, staff, dealers and orders are never written.`);
  say('  Updated rows get a new updated_at (a database trigger), so the catalogue, which lists the most recently updated first, shows them above the rest.');
  return L;
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------------------------------

const PRICE_COLUMNS = new Set(['dp_price', 'mrp_price', 'updated_at', 'tags', 'search_text']);

function sameExcept(a: Row, b: Row, ignore: ReadonlySet<string>): boolean {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!ignore.has(k) && JSON.stringify(a[k] ?? null) !== JSON.stringify(b[k] ?? null)) return false;
  return true;
}

async function apply(db: Db, host: string, o: Options, prods: Prod[], variants: Row[], a: Analysis, say: (s?: string) => void): Promise<boolean> {
  const todo = a.changes.filter((c) => c.changed);
  if (!todo.length) {
    say('\nNothing to change: every matched product is already at the new price.');
    return true;
  }
  const ts = stamp();
  say('\n1. Backup');
  const dir = path.resolve('.local-supabase', 'reset-backups');
  fs.mkdirSync(dir, { recursive: true });
  const backup = path.join(dir, `products-prices-before-${ts}.json`);
  fs.writeFileSync(
    backup,
    JSON.stringify(
      {
        takenAt: new Date().toISOString(),
        project: host,
        options: { mode: o.mode, multiplier: o.multiplier, keepMrp: o.keepMrp, acceptReview: o.acceptReview },
        products: prods.map((p) => p.raw),
        planned: todo.map((c) => ({ id: c.prod.id, sku: c.prod.sku, oldDp: c.prod.dp, oldMrp: c.prod.mrp, oldTags: c.prod.tags, newDp: c.newDp, newMrp: c.newMrp, newTags: c.newTags })),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  say(`  all ${prods.length} product rows and the plan: ${backup}`);

  // Oldest first, so the catalogue's "most recently updated first" order among these products stays as it was.
  const order = [...todo].sort((x, y) => x.prod.updatedAt.localeCompare(y.prod.updatedAt) || x.prod.createdAt.localeCompare(y.prod.createdAt));
  say(`\n2. Write ${order.length} product(s), one at a time`);
  const stale: string[] = [];
  let done = 0;
  for (const c of order) {
    const patch: Row = { dp_price: c.newDp, mrp_price: c.newMrp };
    if (c.newTags) patch.tags = c.newTags;
    // Only if the price is still what was read: a person who edited it meanwhile is never overwritten.
    const { data, error } = await db.from('products').update(patch).eq('id', c.prod.id).eq('dp_price', c.prod.dp).eq('mrp_price', c.prod.mrp).select('id');
    if (error) throw new Error(`Updating ${c.prod.sku} failed after ${done} product(s): ${error.message}. The backup is ${backup}. Fix the cause and run again: finished products are skipped.`);
    if (!data?.length) stale.push(c.prod.sku);
    else done++;
    if ((done + stale.length) % 25 === 0 || done + stale.length === order.length) say(`  ${done + stale.length}/${order.length}`);
  }
  if (stale.length) say(`  SKIPPED, the price changed in Cloud after it was read: ${stale.join(', ')}. Run the dry run again.`);

  say('\n3. Verification, read back from Cloud');
  let ok = stale.length === 0;
  const check = (pass: boolean, label: string) => {
    if (!pass) ok = false;
    say(`  ${pass ? 'PASS' : 'FAIL'}  ${label}`);
  };
  const afterRows = await readAll(db, 'products');
  const afterVariants = await readAll(db, 'product_variants');
  const after = new Map(afterRows.map((r) => [String(r.id), r]));
  check(afterRows.length === prods.length, `product count unchanged (${prods.length} before, ${afterRows.length} now)`);
  const wrong = order.filter((c) => !stale.includes(c.prod.sku)).filter((c) => {
    const r = after.get(c.prod.id);
    return !r || !same(Number(r.dp_price), c.newDp) || !same(Number(r.mrp_price), c.newMrp);
  });
  check(!wrong.length, `every updated product has its expected dp_price and mrp_price (${order.length - stale.length} checked)${wrong.length ? `: ${wrong.map((c) => c.prod.sku).join(', ')}` : ''}`);
  const inverted = afterRows.filter((r) => Number(r.mrp_price) < Number(r.dp_price));
  check(!inverted.length, `0 products have mrp_price < dp_price${inverted.length ? `: ${inverted.map((r) => String(r.sku_code)).join(', ')}` : ''}`);
  const touched = new Set(order.map((c) => c.prod.id));
  const moved = prods.filter((p) => {
    const r = after.get(p.id);
    return !r || !sameExcept(p.raw, r, touched.has(p.id) ? PRICE_COLUMNS : new Set<string>());
  });
  check(!moved.length, `nothing but price, tags and updated_at changed on any product; products not updated are identical${moved.length ? `: ${moved.map((p) => p.sku).join(', ')}` : ''}`);
  const leftTbc = order.filter((c) => (after.get(c.prod.id)?.tags as string[] | undefined)?.includes('price-tbc'));
  check(!leftTbc.length, `no updated product still carries the price-tbc tag${leftTbc.length ? `: ${leftTbc.map((c) => c.prod.sku).join(', ')}` : ''}`);
  check(afterVariants.length === variants.length && fingerprint(afterVariants) === fingerprint(variants), `product_variants unchanged, photos included (${variants.length} colours)`);
  if (ok) say(`\nDone. ${done} product(s) updated. To undo, the old prices are in ${backup}.`);
  return ok;
}

// ---------------------------------------------------------------------------------------------------------------------

function parseArgs(argv: readonly string[]): Options {
  let execute = false;
  let dryRun = false;
  let file: string | undefined;
  let mode: Options['mode'] = 'dp';
  let multiplier = DEFAULT_MULTIPLIER;
  let keepMrp = false;
  let acceptReview = false;
  const usage = 'Usage: npx tsx scripts/update-cloud-prices.ts [--dry-run | --yes] [--file <path>] [--mode dp|mrp] [--mrp-multiplier <n>] [--keep-mrp] [--accept-review]';
  const value = (i: number) => {
    const v = argv[i + 1];
    if (!v || v.startsWith('--')) throw new Error(`${argv[i]} needs a value. ${usage}`);
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') execute = true;
    else if (a === '--dry-run') dryRun = true;
    else if (a === '--keep-mrp') keepMrp = true;
    else if (a === '--accept-review') acceptReview = true;
    else if (a === '--file') file = value(i++);
    else if (a === '--mode') {
      const v = value(i++);
      if (v !== 'dp' && v !== 'mrp') throw new Error(`--mode must be dp or mrp, not "${v}".`);
      mode = v;
    } else if (a === '--mrp-multiplier') {
      multiplier = Number(value(i++));
      if (!Number.isFinite(multiplier) || multiplier < 1 || multiplier > 5) throw new Error('--mrp-multiplier must be a number from 1 to 5.');
    } else throw new Error(`Unknown option "${a}". ${usage}`);
  }
  if (execute && dryRun) throw new Error('Use --dry-run or --yes, not both.');
  if (keepMrp && mode !== 'dp') throw new Error('--keep-mrp only makes sense with --mode dp.');
  const found = file ?? DEFAULT_FILES.find((f) => fs.existsSync(f));
  if (!found || !fs.existsSync(found)) throw new Error(`Cannot find the workbook. Put it at ${DEFAULT_FILES[0]} or pass --file <path>.`);
  return { execute, file: path.resolve(found), mode, multiplier, keepMrp, acceptReview };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out: string[] = [];
  const say = (s = '') => {
    out.push(s);
    console.log(s);
  };

  const sheet = readSheet(o.file);
  if (sheet.errors.length) {
    for (const e of sheet.errors) console.error(`error: ${e}`);
    throw new Error(`${sheet.errors.length} problem(s) in the sheet. Nothing was touched.`);
  }
  const { db, host } = connect();
  const prods = (await readAll(db, 'products')).map(toProd);
  const variants = await readAll(db, 'product_variants');
  const a = analyse(sheet.rows, prods, o);

  const report = buildReport(o, host, sheet, prods, variants, a);
  for (const l of report) say(l);

  const blockers: string[] = [];
  if (a.invalid.length) blockers.push(`${a.invalid.length} product(s) would get an invalid price: ${a.invalid.map((c) => c.prod.sku).join(', ')}`);
  if (!a.changes.length) blockers.push('no sheet row matched a product');

  const reportFile = path.resolve('.local-supabase', o.execute ? `price-update-applied-${stamp()}.txt` : 'price-update-dry-run.txt');
  const save = () => {
    fs.mkdirSync(path.dirname(reportFile), { recursive: true });
    fs.writeFileSync(reportFile, `${out.join('\n')}\n`, { mode: 0o600 });
    console.log(`\nReport saved: ${reportFile}`);
  };

  if (!o.execute) {
    say('\nDry run finished. Nothing was written.');
    if (blockers.length) {
      say('BLOCKED: --yes would write nothing until these are solved:');
      for (const b of blockers) say(`  - ${b}`);
      process.exitCode = 1;
    } else {
      const flags = [o.mode !== 'dp' ? `--mode ${o.mode}` : '', o.multiplier !== DEFAULT_MULTIPLIER ? `--mrp-multiplier ${o.multiplier}` : '', o.keepMrp ? '--keep-mrp' : '', o.acceptReview ? '--accept-review' : '']
        .filter(Boolean)
        .join(' ');
      say(`To write these prices once you have checked the table above:\n  npx tsx scripts/update-cloud-prices.ts ${flags ? `${flags} ` : ''}--yes`);
    }
    save();
    return;
  }
  if (blockers.length) {
    save();
    throw new Error(`Nothing was written: ${blockers.join('; ')}`);
  }
  try {
    const ok = await apply(db, host, o, prods, variants, a, say);
    if (!ok) process.exitCode = 1;
  } finally {
    save();
  }
}

main().catch((e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
