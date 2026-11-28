/**
 * Real catalogue importer. Turns the raw `products/` folder (brand/category folders of catalogue
 * photos + the GENERAL price-list PDF) into products + colour variants:
 *
 *   products/<BRAND>/<CATEGORY>/<model> <colour>.jpg   ->  one product per model, one variant per colour
 *   products/GENERAL/OTHERS F.pdf                       ->  dealer prices for GENERAL models
 *
 * Photos are compressed to WebP (<=1200px, ~100-150KB), uploaded to the `product-images` bucket and the
 * products are written through the same RPC the admin form uses (`admin_upsert_products`), so every
 * validation, trigger and RLS rule applies. Re-running is safe: SKUs are stable, object names are
 * content hashes, variants are pruned to match the folder.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';
import sharp from 'sharp';

export type Brand = 'WESTLA' | 'WONDERWOOD' | 'GENERAL';

// ---------------------------------------------------------------------------
// Vocabulary
// ---------------------------------------------------------------------------
const BRAND_DIRS: Record<string, Brand> = { vesla: 'WESTLA', westla: 'WESTLA', wonterwud: 'WONDERWOOD', wonderwood: 'WONDERWOOD', general: 'GENERAL' };
const BRAND_CODE: Record<Brand, string> = { WESTLA: 'WL', WONDERWOOD: 'WW', GENERAL: 'GN' };

type Cat = { title: string; code: string; noun: string; placeholderDp: number };
const CATS: Record<string, Cat> = {
  'cafteria chair': { title: 'Cafeteria Chair', code: 'CAF', noun: 'cafeteria chair', placeholderDp: 3200 },
  'centre table': { title: 'Centre Table', code: 'CTR', noun: 'centre table', placeholderDp: 5500 },
  'counter chair': { title: 'Counter Chair', code: 'CNT', noun: 'counter chair', placeholderDp: 4200 },
  'lounge chair': { title: 'Lounge Chair', code: 'LNG', noun: 'lounge chair', placeholderDp: 9500 },
  'office chair': { title: 'Office Chair', code: 'OFF', noun: 'office chair', placeholderDp: 8500 },
  'office chairs': { title: 'Office Chair', code: 'OFF', noun: 'office chair', placeholderDp: 8500 },
  'outdoor set': { title: 'Outdoor Set', code: 'OUT', noun: 'outdoor set', placeholderDp: 18000 },
  'table only': { title: 'Table', code: 'TBL', noun: 'table', placeholderDp: 7500 },
  'upholstered chair': { title: 'Upholstered Chair', code: 'UPH', noun: 'upholstered chair', placeholderDp: 5800 },
  other: { title: 'Other', code: 'OTH', noun: '', placeholderDp: 2500 },
};
const EXTRA_CATS: Record<string, Cat> = {
  'Plastic Chair': { title: 'Plastic Chair', code: 'PLC', noun: '', placeholderDp: 1800 },
  'Kids Chair': { title: 'Kids Chair', code: 'KID', noun: '', placeholderDp: 900 },
  Storage: { title: 'Storage', code: 'STO', noun: '', placeholderDp: 1400 },
  Stool: { title: 'Stool', code: 'STL', noun: '', placeholderDp: 900 },
  'Swing Chair': { title: 'Swing Chair', code: 'SWG', noun: '', placeholderDp: 14000 },
  'Upholstered Chair': CATS['upholstered chair'],
};

/** Display name, hex and short code for every colour word seen in the folder. */
const COLOURS: Record<string, { hex: string; code: string }> = {
  grey: { hex: '#8A8F96', code: 'GRY' },
  white: { hex: '#F2F2F2', code: 'WHT' },
  black: { hex: '#1F1F1F', code: 'BLK' },
  red: { hex: '#B42318', code: 'RED' },
  green: { hex: '#3F6B3A', code: 'GRN' },
  coffee: { hex: '#5C4033', code: 'COF' },
  teak: { hex: '#A0612B', code: 'TEK' },
  yellow: { hex: '#E3B23C', code: 'YEL' },
  blue: { hex: '#1D4ED8', code: 'BLU' },
  maroon: { hex: '#5E1F2B', code: 'MRN' },
  beige: { hex: '#D8C3A5', code: 'BGE' },
  brown: { hex: '#6B4A32', code: 'BRN' },
  orange: { hex: '#D9702E', code: 'ORG' },
  pista: { hex: '#B7D3B0', code: 'PST' },
  peacock: { hex: '#1F6F78', code: 'PCK' },
  olive: { hex: '#6B7A3A', code: 'OLV' },
  tan: { hex: '#B58B5A', code: 'TAN' },
  cream: { hex: '#EFE6D2', code: 'CRM' },
  gold: { hex: '#C8A24A', code: 'GLD' },
  skin: { hex: '#E2B796', code: 'SKN' },
  rdb: { hex: '#8B5E4A', code: 'RDB' },
  wb: { hex: '#3E2A26', code: 'WB' },
};
const COLOUR_UPPER = new Set(['rdb', 'wb']);
const WORD_FIXES: Record<string, string> = {
  cofee: 'coffee', greeen: 'green', gray: 'grey', meroon: 'maroon', vineer: 'veneer', plua: 'plus', cussion: 'cushion', lenia: 'linea', nial: 'nia', cafteria: 'cafeteria', vistor: 'visitor', orenge: 'orange',
};

type Override = { model?: string; colour?: string; name?: string; category?: string; drop?: boolean; sheet?: boolean; hex?: string; tags?: string[] };
/** Files whose names cannot be parsed reliably (verified by eye against the photos). Keys: path under products/, lower-case. */
const OVERRIDES: Record<string, Override> = {
  'general/other/chair-maggi-b.jpg': { model: 'Chair Maggi', colour: 'Teal', hex: '#1BA6B8', category: 'Plastic Chair' },
  'general/other/chair-maggi-y.jpg': { model: 'Chair Maggi', colour: 'Yellow', category: 'Plastic Chair' },
  'general/other/chair-maggi.jpg': { model: 'Chair Maggi', colour: 'Red', category: 'Plastic Chair' },
  'general/other/genius-y.jpg': { model: 'Chair Genius', colour: 'Yellow', category: 'Kids Chair' },
  'general/other/genius.jpg': { model: 'Chair Genius', colour: 'Green', hex: '#8DBE2F', category: 'Kids Chair' },
  'general/other/baby-chair-panda.jpg': { model: 'Baby Chair Panda', colour: 'Lime', hex: '#C6DB2F', category: 'Kids Chair' },
  'general/other/baby-chair-panda.jpg-red.jpg': { model: 'Baby Chair Panda', colour: 'Red', category: 'Kids Chair' },
  'general/other/big-shoe-rack.jpg': { model: 'Big Shoe Rack', category: 'Storage' },
  'general/other/chair-lipstick.jpg': { model: 'Chair Lipstick', category: 'Plastic Chair' },
  'general/other/charlie.jpg': { model: 'Chair Charlie', colour: 'Brown', category: 'Plastic Chair' },
  'general/other/sofachair.jpg': { drop: true }, // same photo as Charlie.jpg
  // GENERAL/TABLE ONLY holds copies of the Wonderwood centre-table pages
  'general/table only/co 1.jpg': { drop: true },
  'general/table only/co 2.jpg': { drop: true },
  'general/table only/cr 01.jpg': { drop: true },
  'wonterwud/upholstered chair/evo g (1).jpg': { model: 'Evo', colour: 'Grey' },
  'wonterwud/upholstered chair/evo t.jpg': { model: 'Evo', colour: 'Teak' },
  'wonterwud/outdoor set/lazy.jpeg': { model: 'Lazy rocking chair with ottoman' },
  'general/other/laundry-basket-marina.jpg': { model: 'Laundry Basket Marina', colour: 'Brown', category: 'Storage' },
  'general/other/laundry-basket-marina.jpg-c.jpg': { model: 'Laundry Basket Marina', colour: 'Dark brown', hex: '#3B2A22', category: 'Storage' },
  'general/other/monty.jpg': { model: 'Chair Monty', colour: 'Brown', category: 'Kids Chair' },
  'general/other/stool.jpg': { model: 'Stool Murfi', colour: 'Maroon', category: 'Stool' },
  'general/other/panther.jpg': { model: 'Panther', colour: 'Mint green', hex: '#A5DCC6', category: 'Plastic Chair' },
  'general/other/untitled-1.jpg': { model: 'Tufted accent chair', colour: 'Tan', category: 'Upholstered Chair', tags: ['name-tbc'] },
  'general/other/swing-chair-g.jpg': { model: 'Swing chair 8043', category: 'Swing Chair' },
  'wonterwud/centre table/untitled-1.jpg': { name: 'Centre table CR-01', model: 'CR-01' },
  'wonterwud/centre table/untitled-1-27.jpg': { name: 'Centre table CO-1', model: 'CO-1' },
  'wonterwud/centre table/untitled-1-28.jpg': { name: 'Centre table CO-2', model: 'CO-2' },
  'wonterwud/centre table/untitled-1-29.jpg': { name: 'Centre table 70-101', model: '70-101' },
  'wonterwud/centre table/untitled-1-30.jpg': { name: 'Centre table 67-101', model: '67-101' },
  'wonterwud/centre table/centre table y3-1.jpg': { name: 'Centre table Y3-1', model: 'Y3-1' },
  'wonterwud/upholstered chair/60585067-c530-4d79-8a22-547653c869f6.jpg': { model: 'Sora', colour: 'Beige' },
  'wonterwud/upholstered chair/s-o-r-a.jpg': { model: 'Sora', colour: 'Teak' },
  'wonterwud/upholstered chair/zivana.jpg-w.jpg': { model: 'Zivana', colour: 'Teak' },
  'wonterwud/lounge chair/yabu-chair.jpg': { model: 'Yabu', colour: 'Yellow' },
  'wonterwud/lounge chair/yabu-chair.jpg-beige.jpg': { model: 'Yabu', colour: 'Beige' },
  'wonterwud/lounge chair/yabu-m.jpg': { model: 'Yabu', colour: 'Beige', sheet: true },
  'wonterwud/table only/geta.jpg': { model: 'Geta', colour: 'White' },
  'wonterwud/table only/geta.jpg-lb.jpg': { model: 'Geta', colour: 'Black' },
  'wonterwud/table only/geta-90.jpg': { model: 'Geta 90', colour: 'White' },
  'wonterwud/table only/geta-80cm.jpg': { model: 'Geta 80', colour: 'White' },
  'wonterwud/table only/135-counter-table.jpg': { model: '135 counter table', colour: 'Black' },
  'vesla/table only/135-table.jpg-b.jpg': { model: '135 table', colour: 'Black' },
  'vesla/table only/135-table.jpg-g.jpg': { model: '135 table', colour: 'Grey' },
  'wonterwud/cafteria chair/bonjo g.jpg': { model: 'Bonjo', colour: 'Grey' },
  'wonterwud/cafteria chair/bonjo p.jpg': { model: 'Bonjo', colour: 'Peacock green', hex: '#1F6F78' },
  'wonterwud/cafteria chair/neptune  without grey  cussion.jpeg': { model: 'Neptune without cushion', colour: 'Grey' },
  'wonterwud/cafteria chair/neptune  without peacock  cussion.jpeg': { model: 'Neptune without cushion', colour: 'Peacock green', hex: '#1F6F78' },
  'wonterwud/outdoor set/geta coffee table white.jpg': { model: 'Geta coffee table set', colour: 'White' },
  'vesla/outdoor set/emin coffee.jpg': { model: 'Emin coffee table set' },
  'wonterwud/counter chair/pritto-with-table.jpg': { model: 'Pritto set 1+2' },
  'vesla/cafteria chair/relax sitout chair.jpg': { model: 'Relax sitout chair', colour: 'Green' },
  'vesla/cafteria chair/prodo meroon.jpg': { model: 'Prodo', colour: 'Maroon' },
  'vesla/lounge chair/signature.jpg-t.jpg': { model: 'Signature', colour: 'Teak' },
  'wonterwud/lounge chair/halo--m.jpg': { model: 'Halo', sheet: true },
  'vesla/lounge chair/nexo--m.jpg': { model: 'Nexo', sheet: true },
  'vesla/lounge chair/vertex--m.jpg': { model: 'Vertex chair', sheet: true },
  'wonterwud/lounge chair/zoren-m.jpg': { model: 'Zoren', sheet: true },
};
/** Typos in the price list -> the spelling used by the photo files. */
const PRICE_ALIASES: Record<string, string> = { snanly: 'stanly', meloni: 'melani', vanila: 'vanilla' };
const MRP_FROM_DP = 1.65;

// ---------------------------------------------------------------------------
// Parsing
// ---------------------------------------------------------------------------
export type ParsedImage = { abs: string; rel: string; sheet: boolean; angle: number };
export type ParsedVariant = { sku: string; colour: string; hex: string | null; images: ParsedImage[] };
export type ParsedProduct = {
  sku: string;
  name: string;
  brand: Brand;
  category: string;
  model: string;
  dp: number;
  mrp: number;
  priced: boolean;
  tags: string[];
  variants: ParsedVariant[];
};
export type ScanReport = { products: ParsedProduct[]; skipped: string[]; duplicates: string[]; unpriced: string[]; priceListHits: number };

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
const titleWord = (w: string) => (/\d/.test(w) || w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1));
const isImage = (f: string) => /\.(jpe?g|png|webp)$/i.test(f);

function listFiles(dir: string): string[] {
  const out: string[] = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(p));
    else out.push(p);
  }
  return out;
}

type Parsed = { model: string; colour: string | null; hex: string | null; angle: number; sheet: boolean };

function parseStem(file: string): Parsed {
  let s = path.parse(file).name;
  s = s.replace(/\.(jpe?g|png)-/gi, ' ').replace(/\.(jpe?g|png)$/i, '');
  s = s.toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[_-]+/g, ' ').replace(/\bmoon light\b/g, 'moonlight').replace(/\bo\.? ?green\b/g, 'olive green');
  let tokens = s.split(/\s+/).filter(Boolean).map((t) => WORD_FIXES[t] ?? t);

  let sheet = false;
  if (tokens.length > 1 && tokens[tokens.length - 1] === 'm') {
    sheet = true;
    tokens = tokens.slice(0, -1);
  }
  let angle = 0;
  if (tokens.length > 1 && /^\d$/.test(tokens[tokens.length - 1])) angle = Number(tokens.pop());

  const colourTokens: string[] = [];
  while (tokens.length > 1) {
    const t = tokens[tokens.length - 1];
    if (t in COLOURS || (t === '&' && colourTokens.length > 0)) colourTokens.unshift(tokens.pop() as string);
    else break;
  }
  const colourWords = colourTokens.filter((t) => t !== '&');
  const colour = colourWords.length
    ? colourTokens
        .map((t, i) => (COLOUR_UPPER.has(t) ? t.toUpperCase() : i === 0 ? t[0].toUpperCase() + t.slice(1) : t))
        .join(' ')
        .replace(/ & /g, ' & ')
    : null;
  const hexKey = colourWords.length ? (colourWords.length > 1 && colourWords[0] === 'olive' ? 'olive' : colourWords[0]) : null;
  return { model: tokens.join(' '), colour, hex: hexKey ? (COLOURS[hexKey]?.hex ?? null) : null, angle, sheet };
}

function colourCode(name: string): string {
  const words = name.toLowerCase().split(/[\s&]+/).filter(Boolean);
  const code = words.map((w) => COLOURS[w]?.code ?? w.slice(0, 3).toUpperCase()).join('');
  return (code || 'STD').slice(0, 8);
}

const titleCase = (s: string) => s.split(/\s+/).filter(Boolean).map(titleWord).join(' ');

function displayName(model: string, cat: Cat): string {
  const hasNoun = !cat.noun || /\b(set|rack|basket|stool|chair|table)\b/.test(model.toLowerCase());
  return titleCase(hasNoun ? model : `${model} ${cat.noun}`);
}

export function parsePriceItems(items: { str: string; x: number; y: number }[]): Map<string, number> {
  const prices = new Map<string, number>();
  const isNum = (s: string) => /^[\d,\s]+$/.test(s) && /\d/.test(s);
  const nonNames = new Set(['cafteria chair', 'counter chairs', 'office chairs', 'o t h e r s']);
  for (const n of items) {
    const label = n.str.trim();
    if (!label || isNum(label) || nonNames.has(label.toLowerCase()) || label.toLowerCase() in COLOURS || label.toLowerCase() === 'maroon' || label.toLowerCase() === 'pista') continue;
    const below = items.filter((p) => isNum(p.str) && n.y - p.y > 4 && n.y - p.y <= 40);
    const first = below.filter((p) => Math.abs(p.x - n.x) <= 14).sort((a, b) => b.y - a.y)[0];
    if (!first) continue;
    // a price can be split into several text runs on one line ("12,78" + "0", "10" + ",780")
    const frags = below.filter((p) => Math.abs(p.y - first.y) <= 3 && p.x >= first.x - 2 && p.x - first.x <= 70).sort((a, b) => a.x - b.x);
    const value = Number(frags.map((f) => f.str.replace(/[\s,]/g, '')).join(''));
    if (!Number.isFinite(value) || value < 500) continue;
    let key = squash(label.replace(/\bchairs?\b/gi, ''));
    key = PRICE_ALIASES[key] ?? key;
    prices.set(key, value);
  }
  return prices;
}

async function readPriceList(pdfPath: string): Promise<Map<string, number>> {
  const all = new Map<string, number>();
  if (!fs.existsSync(pdfPath)) return all;
  const spec = 'pdfjs-dist/legacy/build/pdf.mjs';
  const pdfjs = (await import(spec)) as {
    getDocument: (o: unknown) => { promise: Promise<{ numPages: number; getPage: (n: number) => Promise<{ getTextContent: () => Promise<{ items: { str: string; transform: number[] }[] }> }> }> };
  };
  const doc = await pdfjs.getDocument({ data: new Uint8Array(fs.readFileSync(pdfPath)), useSystemFonts: true }).promise;
  for (let i = 1; i <= doc.numPages; i++) {
    const text = await (await doc.getPage(i)).getTextContent();
    const items = text.items.filter((t) => t.str.trim()).map((t) => ({ str: t.str, x: t.transform[4], y: t.transform[5] }));
    for (const [k, v] of parsePriceItems(items)) all.set(k, v);
  }
  return all;
}

/** Cheap fingerprint of products/ (paths, sizes, mtimes) so dev:local only re-imports when the folder changes. */
export function catalogueSignature(root: string): string | null {
  if (!fs.existsSync(root)) return null;
  const files = listFiles(root).filter((f) => isImage(f) || /\.pdf$/i.test(f));
  if (!files.some(isImage)) return null;
  const h = createHash('sha1');
  for (const f of files.sort()) {
    const st = fs.statSync(f);
    h.update(`${path.relative(root, f)}|${st.size}|${Math.round(st.mtimeMs)}
`);
  }
  return h.digest('hex');
}

export async function scanCatalogue(root: string): Promise<ScanReport> {
  const skipped: string[] = [];
  const duplicates: string[] = [];
  type Entry = { abs: string; rel: string; brand: Brand; cat: Cat; model: string; colour: string | null; hex: string | null; angle: number; sheet: boolean; name?: string; tags: string[] };
  const entries: Entry[] = [];

  for (const abs of listFiles(root).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))) {
    const rel = path.relative(root, abs).split(path.sep).join('/');
    const parts = rel.split('/');
    if (!isImage(abs)) {
      if (!/\.pdf$/i.test(abs)) skipped.push(rel);
      continue;
    }
    const brand = BRAND_DIRS[parts[0].toLowerCase()];
    const cat = CATS[(parts[1] ?? '').toLowerCase()];
    if (!brand || parts.length < 3 || !cat) {
      skipped.push(rel);
      continue;
    }
    const ov = OVERRIDES[rel.toLowerCase()] ?? {};
    if (ov.drop) {
      duplicates.push(`${rel} (copy of a photo that is already imported from another folder)`);
      continue;
    }
    const auto = parseStem(parts[parts.length - 1]);
    const catUse = ov.category ? (EXTRA_CATS[ov.category] ?? cat) : cat;
    entries.push({
      abs,
      rel,
      brand,
      cat: catUse,
      model: ov.model ?? auto.model,
      colour: ov.colour ?? (ov.model && !ov.colour ? null : auto.colour),
      hex: ov.hex ?? (ov.colour ? (COLOURS[ov.colour.toLowerCase().split(' ')[0]]?.hex ?? null) : auto.hex),
      angle: auto.angle,
      sheet: ov.sheet ?? auto.sheet,
      name: ov.name,
      tags: ov.tags ?? [],
    });
  }

  const keep = entries;

  const priceList = await readPriceList(path.join(root, 'GENERAL', 'OTHERS F.pdf'));

  const groups = new Map<string, Entry[]>();
  for (const e of keep) {
    const key = `${e.brand}|${e.cat.code}|${squash(e.model)}`;
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(e);
  }

  const usedSkus = new Set<string>();
  const products: ParsedProduct[] = [];
  const unpriced: string[] = [];
  let priceListHits = 0;
  for (const list of groups.values()) {
    const first = list[0];
    const slugBase = first.model.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'ITEM';
    const prefix = `${BRAND_CODE[first.brand]}-${first.cat.code}-`;
    let sku = prefix + slugBase;
    for (let n = 2; usedSkus.has(sku); n++) sku = `${prefix}${slugBase.slice(0, 28)}-${n}`;
    usedSkus.add(sku);

    const byColour = new Map<string, ParsedVariant>();
    const usedVariantSkus = new Set<string>();
    for (const e of list) {
      const colour = e.colour ?? 'Standard';
      const ckey = colour.toLowerCase();
      let v = byColour.get(ckey);
      if (!v) {
        let vsku = `${sku}-${colourCode(colour)}`;
        for (let n = 2; usedVariantSkus.has(vsku); n++) vsku = `${sku}-${colourCode(colour)}${n}`;
        usedVariantSkus.add(vsku);
        v = { sku: vsku, colour, hex: e.colour ? e.hex : null, images: [] };
        byColour.set(ckey, v);
      }
      v.images.push({ abs: e.abs, rel: e.rel, sheet: e.sheet, angle: e.angle });
    }
    const variants = [...byColour.values()];
    for (const v of variants) v.images.sort((a, b) => Number(a.sheet) - Number(b.sheet) || a.angle - b.angle);
    // a variant that only exists as a dimension sheet is not a real colour: fold it into the first variant
    if (variants.length > 1) {
      for (const v of [...variants]) {
        if (v.images.every((i) => i.sheet) && v.colour === 'Standard') {
          variants[0].images.push(...v.images);
          variants.splice(variants.indexOf(v), 1);
        }
      }
    }

    const modelKey = squash(first.model.replace(/\bchairs?\b/gi, ''));
    const price = first.brand === 'GENERAL' ? priceList.get(modelKey) : undefined;
    const dp = price ?? first.cat.placeholderDp;
    const mrp = Math.round((dp * MRP_FROM_DP) / 10) * 10;
    if (price !== undefined) priceListHits++;
    else unpriced.push(`${first.brand} ${first.cat.title}: ${first.model}`);

    products.push({
      sku,
      name: first.name ? titleCase(first.name) : displayName(first.model, first.cat),
      brand: first.brand,
      category: first.cat.title,
      model: first.model,
      dp,
      mrp,
      priced: price !== undefined,
      tags: [...new Set([...list.flatMap((e) => e.tags), ...(price === undefined ? ['price-tbc'] : [])])],
      variants,
    });
  }
  products.sort((a, b) => a.brand.localeCompare(b.brand) || a.category.localeCompare(b.category) || a.name.localeCompare(b.name));
  return { products, skipped, duplicates, unpriced, priceListHits };
}

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------
const TARGET_BYTES = 150 * 1024;

export async function toWebp(file: string): Promise<Buffer> {
  const base = sharp(file).rotate().resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true });
  let out = Buffer.alloc(0);
  for (const quality of [92, 86, 80, 72, 64, 56]) {
    out = await base.clone().webp({ quality, effort: 4 }).toBuffer();
    if (out.length <= TARGET_BYTES) break;
  }
  return out;
}

async function pool<T>(items: T[], size: number, worker: (item: T, index: number) => Promise<void>) {
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(size, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        await worker(items[i], i);
      }
    }),
  );
}

// ---------------------------------------------------------------------------
// Import
// ---------------------------------------------------------------------------
export type ImportOptions = {
  root: string;
  supabaseUrl: string;
  anonKey: string;
  employeeEmail: string;
  password: string;
  cacheDir?: string;
  /** SKUs of generated sample products to delete first (local dev placeholders). */
  removeSkus?: string[];
  log?: (m: string) => void;
};

export async function importRealProducts(opts: ImportOptions): Promise<{ products: number; variants: number; photos: number; bytes: number }> {
  const log = opts.log ?? (() => {});
  const report = await scanCatalogue(opts.root);
  const supabase = createClient(opts.supabaseUrl, opts.anonKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error: signInError } = await supabase.auth.signInWithPassword({ email: opts.employeeEmail, password: opts.password });
  if (signInError) throw new Error(`Could not sign in as the importing admin: ${signInError.message}`);

  if (opts.removeSkus?.length) {
    const { data: old } = await supabase.from('product_variants').select('images, products!inner(sku_code)').in('products.sku_code', opts.removeSkus);
    const paths = (old ?? []).flatMap((v) => (v as { images: string[] }).images);
    await supabase.from('products').delete().in('sku_code', opts.removeSkus);
    if (paths.length) await supabase.storage.from('product-images').remove(paths);
  }

  if (opts.cacheDir) fs.mkdirSync(opts.cacheDir, { recursive: true });
  const jobs = report.products.flatMap((p) => p.variants.flatMap((v) => v.images.map((img) => ({ p, v, img }))));
  const objectNames = new Map<string, string>(); // abs path -> storage object name
  let photos = 0;
  let bytes = 0;
  let done = 0;
  await pool(jobs, 6, async ({ p, v, img }) => {
    const stat = fs.statSync(img.abs);
    const cacheKey = createHash('sha1').update(`${img.rel}|${stat.size}|${stat.mtimeMs}|v2`).digest('hex');
    const cacheFile = opts.cacheDir ? path.join(opts.cacheDir, `${cacheKey}.webp`) : null;
    let webp: Buffer;
    if (cacheFile && fs.existsSync(cacheFile)) webp = fs.readFileSync(cacheFile);
    else {
      webp = await toWebp(img.abs);
      if (cacheFile) fs.writeFileSync(cacheFile, webp);
    }
    const name = `products/${p.sku}/${v.sku}/${createHash('sha1').update(webp).digest('hex').slice(0, 12)}.webp`;
    let lastError = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      const { error } = await supabase.storage.from('product-images').upload(name, webp, { contentType: 'image/webp', cacheControl: '31536000', upsert: true });
      if (!error) {
        lastError = '';
        break;
      }
      lastError = error.message;
    }
    if (lastError) throw new Error(`Upload failed for ${img.rel}: ${lastError}`);
    objectNames.set(`${v.sku}|${img.abs}`, name);
    photos++;
    bytes += webp.length;
    if (++done % 50 === 0 || done === jobs.length) log(`  photos ${done}/${jobs.length}`);
  });

  const payload = report.products.map((p) => ({
    sku_code: p.sku,
    name: p.name,
    brand: p.brand,
    sub_brand: null,
    categories: [p.category],
    description: null,
    specs: {},
    manufacturer_info: null,
    dp_price: p.dp,
    mrp_price: p.mrp,
    gst_rate: 18,
    pieces_per_set: 1,
    tags: p.tags,
    is_active: true,
    variants: p.variants.map((v, i) => ({
      variant_sku: v.sku,
      color_name: v.colour,
      color_hex: v.hex ?? '',
      price_delta: 0,
      images: v.images.map((img) => objectNames.get(`${v.sku}|${img.abs}`) as string),
      is_hero: i === 0,
      is_active: true,
    })),
  }));
  for (let i = 0; i < payload.length; i += 15) {
    const { error } = await supabase.rpc('admin_upsert_products', { p_products: payload.slice(i, i + 15), p_prune_variants: true });
    if (error) throw new Error(`Saving products failed: ${error.message}`);
  }
  await supabase.auth.signOut();
  return { products: report.products.length, variants: report.products.reduce((n, p) => n + p.variants.length, 0), photos, bytes };
}
