/**
 * Bulk importer for the INDFURN Promotions (Clearance / Promo Area) stock sheet (.xlsx or .csv).
 *
 * Usage:
 *   npx tsx scripts/import-promo-stock.ts --file <path.xlsx|path.csv> [--dry-run]
 *   npx tsx scripts/import-promo-stock.ts --file <path.xlsx|path.csv> --apply [--include-fuzzy] [--sheet <name>] [--note "<text>"]
 *
 * Safety:
 * - Dry-run is ALWAYS the default: nothing is written unless `--apply` is explicitly passed.
 * - Matches rows against active products & variants in Supabase Cloud using exact variant SKU, exact product SKU,
 *   normalised product name (+ colour), and high-confidence fuzzy token matching.
 * - Multi-colour products without a specified colour are flagged as AMBIGUOUS (never guessed blindly).
 * - On `--apply`, calls `public.admin_set_promo_product` per matched product with `BULK_IMPORT:...` ledger note.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';

export type PromoSheetRow = {
  rowNum: number;
  slNo: string | null;
  rawLabel: string;
  skuHint: string | null;
  colourHint: string | null;
  qty: number;
  displayFloor: boolean | null;
};

export type CatalogVariantCandidate = {
  id: string;
  variant_sku: string;
  color_name: string;
  promo_stock: number | null;
  is_active: boolean;
};

export type CatalogProductCandidate = {
  id: string;
  sku_code: string;
  name: string;
  brand: string;
  is_active: boolean;
  is_promo?: boolean;
  variants: CatalogVariantCandidate[];
};

export type PromoMatchedOutcome = {
  status: 'exact' | 'fuzzy';
  score: number;
  via: string;
  row: PromoSheetRow;
  product: CatalogProductCandidate;
  variant: CatalogVariantCandidate;
};

export type PromoUnmatchedOutcome = {
  status: 'ambiguous' | 'unmatched';
  reason: string;
  row: PromoSheetRow;
  candidates?: string[];
};

export type PromoMatchOutcome = PromoMatchedOutcome | PromoUnmatchedOutcome;

/** Normalises strings for accent/punctuation/whitespace-insensitive matching. */
export function normalizeMatchKey(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

const compactKey = (input: string) => normalizeMatchKey(input).replace(/\s+/g, '');

function tokensOf(input: string): string[] {
  return normalizeMatchKey(input)
    .split(' ')
    .filter((t) => t.length > 0);
}

/** True when two words differ by at most 1 edit (insert, delete, or substitute). */
function withinOneEdit(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
    } else {
      edits += 1;
      if (edits > 1) return false;
      if (a.length > b.length) i += 1;
      else if (b.length > a.length) j += 1;
      else {
        i += 1;
        j += 1;
      }
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** Dice-like token similarity in [0, 1] with prefix & 1-edit typo tolerance for furniture names. */
function tokenSimilarity(a: string, b: string): number {
  const ta = tokensOf(a);
  const tb = tokensOf(b);
  if (!ta.length || !tb.length) return 0;
  const setB = new Set(tb);
  let hits = 0;
  for (const t of ta) {
    if (setB.has(t)) hits += 1;
    else if (t.length >= 4 && tb.some((x) => x.length >= 4 && withinOneEdit(t, x))) hits += 0.85;
    else if (t.length >= 3 && tb.some((x) => x.startsWith(t) || t.startsWith(x))) hits += 0.75;
  }
  return (2 * hits) / (ta.length + tb.length);
}

function parseBoolCell(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw;
  const s = String(raw ?? '').trim().toLowerCase();
  if (!s) return null;
  if (['yes', 'y', 'true', '1', 'floor', 'display', 'g3'].includes(s)) return true;
  if (['no', 'n', 'false', '0', 'app', 'warehouse', 'godown'].includes(s)) return false;
  return null;
}

function parseQtyCell(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0 && Math.floor(raw) === raw) {
    return raw <= 99999 ? raw : null;
  }
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const cleaned = s.replace(/\s*(pcs?|nos?\.?|units?)\s*$/i, '').trim();
  if (!/^\d{1,5}$/.test(cleaned)) return null;
  return Number(cleaned);
}

const HEADER_ALIASES = {
  sl: ['sl no', 'slno', 'sl', 's no', 'sno', 'sr no', 'no', '#'],
  label: ['product name sku', 'product name', 'product', 'item', 'item name', 'model', 'model name', 'name', 'description', 'particulars'],
  sku: ['sku', 'sku code', 'variant sku', 'product sku', 'code', 'item code', 'model code'],
  colour: ['colour', 'color', 'finish', 'shade', 'variant'],
  qty: ['qty', 'quantity', 'stock', 'pcs', 'pieces', 'count', 'promo stock', 'clearance qty', 'avail qty'],
  floor: ['display floor', 'floor', 'g3', 'display'],
};

/** Parses a 2D sheet matrix (`XLSX.utils.sheet_to_json(ws, { header: 1 })`) into structured promo stock rows. */
export function parsePromoSheetMatrix(matrix: unknown[][]): PromoSheetRow[] {
  let headerRow = -1;
  let colSl = -1;
  let colLabel = -1;
  let colSku = -1;
  let colColour = -1;
  let colQty = -1;
  let colFloor = -1;

  for (let r = 0; r < Math.min(matrix.length, 15); r++) {
    const cells = (matrix[r] ?? []).map((c) => normalizeMatchKey(String(c ?? '')));
    const find = (aliases: string[]) => cells.findIndex((c) => aliases.includes(c));
    const qIdx = find(HEADER_ALIASES.qty);
    const lIdx = find(HEADER_ALIASES.label);
    const sIdx = find(HEADER_ALIASES.sku);
    if (qIdx >= 0 && (lIdx >= 0 || sIdx >= 0)) {
      headerRow = r;
      colSl = find(HEADER_ALIASES.sl);
      colLabel = lIdx >= 0 ? lIdx : sIdx;
      colSku = sIdx >= 0 && sIdx !== colLabel ? sIdx : -1;
      colColour = find(HEADER_ALIASES.colour);
      colQty = qIdx;
      colFloor = find(HEADER_ALIASES.floor);
      break;
    }
  }

  // Fallback for headerless 3-column sheet: [Sl No, Product Name / SKU, Qty]
  if (headerRow === -1) {
    colSl = 0;
    colLabel = 1;
    colQty = 2;
  }

  const out: PromoSheetRow[] = [];
  for (let r = headerRow + 1; r < matrix.length; r++) {
    const row = matrix[r] ?? [];
    const rawLabel = String(row[colLabel] ?? '').trim();
    const skuHint = colSku >= 0 ? String(row[colSku] ?? '').trim() || null : null;
    const colourHint = colColour >= 0 ? String(row[colColour] ?? '').trim() || null : null;
    const qty = parseQtyCell(row[colQty]);
    const slNo = colSl >= 0 ? String(row[colSl] ?? '').trim() || null : null;

    if (!rawLabel && !skuHint) continue;
    const normLabel = normalizeMatchKey(rawLabel);
    if (normLabel === 'total' || normLabel === 'grand total' || normLabel.startsWith('total ')) continue;
    if (qty === null) continue;

    out.push({
      rowNum: r + 1,
      slNo,
      rawLabel: rawLabel || skuHint || '',
      skuHint,
      colourHint,
      qty,
      displayFloor: colFloor >= 0 ? parseBoolCell(row[colFloor]) : null,
    });
  }
  return out;
}

function pickVariantForProduct(
  product: CatalogProductCandidate,
  colourHint: string | null,
  rawLabel: string,
): { variant: CatalogVariantCandidate; note: string } | { ambiguous: string } {
  const active = product.variants.filter((v) => v.is_active);
  if (active.length === 0) return { ambiguous: `Product "${product.name}" has no active colours.` };

  // 1. Explicit colour hint column
  if (colourHint) {
    const target = normalizeMatchKey(colourHint);
    const exact = active.find((v) => normalizeMatchKey(v.color_name) === target || compactKey(v.variant_sku) === compactKey(colourHint));
    if (exact) return { variant: exact, note: 'colour column' };
    const partial = active.filter((v) => normalizeMatchKey(v.color_name).includes(target) || target.includes(normalizeMatchKey(v.color_name)));
    if (partial.length === 1) return { variant: partial[0], note: 'partial colour column' };
    return {
      ambiguous: `Colour "${colourHint}" did not match "${product.name}" (${active.map((v) => v.color_name).join(', ')}).`,
    };
  }

  // 2. Single active colour -> unambiguous
  if (active.length === 1) return { variant: active[0], note: 'single colour' };

  // 3. Inline colour inside rawLabel (e.g. "Harmony Chair Black", "Harmony Chair - Grey", "Harmony Chair (Yellow)")
  const normRaw = normalizeMatchKey(rawLabel);
  const normName = normalizeMatchKey(product.name);
  const remainder = normRaw.startsWith(normName) ? normRaw.slice(normName.length).trim() : normRaw;
  const inlineMatches = active.filter((v) => {
    const cn = normalizeMatchKey(v.color_name);
    if (!cn) return false;
    return remainder === cn || remainder.endsWith(` ${cn}`) || normRaw.endsWith(` ${cn}`);
  });
  if (inlineMatches.length === 1) return { variant: inlineMatches[0], note: 'inline colour' };

  return {
    ambiguous: `Multiple colours on "${product.name}" (${active.map((v) => v.color_name).join(', ')}). Add a Colour column or Variant SKU.`,
  };
}

/**
 * Matches parsed promo sheet rows against catalog products & active variants.
 * Pure function: zero DB I/O, fully unit-testable.
 */
export function matchPromoImportRows(
  sheetRows: readonly PromoSheetRow[],
  catalog: readonly CatalogProductCandidate[],
): PromoMatchOutcome[] {
  const activeProducts = catalog.filter((p) => p.is_active);
  const variantBySku = new Map<string, { product: CatalogProductCandidate; variant: CatalogVariantCandidate }>();
  const productBySku = new Map<string, CatalogProductCandidate>();
  const productByName = new Map<string, CatalogProductCandidate[]>();

  for (const p of activeProducts) {
    productBySku.set(compactKey(p.sku_code), p);
    const nk = normalizeMatchKey(p.name);
    productByName.set(nk, [...(productByName.get(nk) ?? []), p]);
    for (const v of p.variants) {
      if (v.is_active) variantBySku.set(compactKey(v.variant_sku), { product: p, variant: v });
    }
  }

  return sheetRows.map((row): PromoMatchOutcome => {
    const probes = [row.skuHint, row.rawLabel].filter((s): s is string => Boolean(s && s.trim()));

    // 1. Exact variant SKU match
    for (const probe of probes) {
      const hit = variantBySku.get(compactKey(probe));
      if (hit) {
        return { status: 'exact', score: 1, via: 'variant SKU', row, product: hit.product, variant: hit.variant };
      }
    }

    // 2. Exact product SKU match
    for (const probe of probes) {
      const prod = productBySku.get(compactKey(probe));
      if (prod) {
        const picked = pickVariantForProduct(prod, row.colourHint, row.rawLabel);
        if ('variant' in picked) {
          return { status: 'exact', score: 1, via: `product SKU (${picked.note})`, row, product: prod, variant: picked.variant };
        }
        return { status: 'ambiguous', reason: picked.ambiguous, row, candidates: [prod.name] };
      }
    }

    // 3. Exact product name match (or product name + inline colour suffix)
    const normLabel = normalizeMatchKey(row.rawLabel);
    const exactNameHits = productByName.get(normLabel) ?? [];
    if (exactNameHits.length === 1) {
      const prod = exactNameHits[0];
      const picked = pickVariantForProduct(prod, row.colourHint, row.rawLabel);
      if ('variant' in picked) {
        return { status: 'exact', score: 1, via: `name (${picked.note})`, row, product: prod, variant: picked.variant };
      }
      return { status: 'ambiguous', reason: picked.ambiguous, row, candidates: [prod.name] };
    }
    if (exactNameHits.length > 1) {
      return {
        status: 'ambiguous',
        reason: `Multiple products named "${row.rawLabel}". Use SKU to disambiguate.`,
        row,
        candidates: exactNameHits.map((p) => `${p.name} (${p.sku_code})`),
      };
    }

    // Check exact `<product name> <colour>` inline match across all active variants
    const comboHits: { product: CatalogProductCandidate; variant: CatalogVariantCandidate }[] = [];
    for (const p of activeProducts) {
      const pn = normalizeMatchKey(p.name);
      for (const v of p.variants) {
        if (!v.is_active) continue;
        const cn = normalizeMatchKey(v.color_name);
        if (normLabel === `${pn} ${cn}` || (normLabel.startsWith(`${pn} `) && normLabel.slice(pn.length).trim() === cn)) {
          comboHits.push({ product: p, variant: v });
        }
      }
    }
    if (comboHits.length === 1) {
      return { status: 'exact', score: 1, via: 'name + colour', row, product: comboHits[0].product, variant: comboHits[0].variant };
    }

    // 4. Fuzzy token match (threshold >= 0.72, distinct winner by >= 0.08 over runner-up)
    const scored = activeProducts
      .map((p) => {
        const direct = tokenSimilarity(row.rawLabel, p.name);
        let bestVariantScore = direct;
        let bestVariant: CatalogVariantCandidate | null = null;
        for (const v of p.variants) {
          if (!v.is_active) continue;
          const combo = tokenSimilarity(row.rawLabel, `${p.name} ${v.color_name}`);
          if (combo > bestVariantScore) {
            bestVariantScore = combo;
            bestVariant = v;
          }
        }
        return { product: p, score: bestVariantScore, bestVariant };
      })
      .sort((a, b) => b.score - a.score);

    const top = scored[0];
    const second = scored[1];
    if (top && top.score >= 0.72 && (!second || top.score - second.score >= 0.08)) {
      const picked = top.bestVariant && !row.colourHint
        ? { variant: top.bestVariant, note: 'fuzzy name + colour' }
        : pickVariantForProduct(top.product, row.colourHint, row.rawLabel);
      if ('variant' in picked) {
        return {
          status: 'fuzzy',
          score: Number(top.score.toFixed(2)),
          via: picked.note,
          row,
          product: top.product,
          variant: picked.variant,
        };
      }
      return { status: 'ambiguous', reason: picked.ambiguous, row, candidates: [top.product.name] };
    }

    const suggestions = scored
      .filter((s) => s.score >= 0.45)
      .slice(0, 3)
      .map((s) => `${s.product.name} (${s.product.sku_code}, ${Math.round(s.score * 100)}%)`);
    return {
      status: 'unmatched',
      reason: suggestions.length ? `No confident match. Closest: ${suggestions.join('; ')}` : 'No matching active product found.',
      row,
      candidates: suggestions,
    };
  });
}

function parseCliArgs(argv: string[]) {
  let file = '';
  let sheet = '';
  let note = 'Promotions clearance sheet import';
  let apply = false;
  let includeFuzzy = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--apply') apply = true;
    else if (a === '--dry-run') apply = false;
    else if (a === '--include-fuzzy') includeFuzzy = true;
    else if (a === '--file' && argv[i + 1]) file = argv[++i];
    else if (a === '--sheet' && argv[i + 1]) sheet = argv[++i];
    else if (a === '--note' && argv[i + 1]) note = argv[++i];
    else if (!a.startsWith('--') && !file) file = a;
  }
  return { file, sheet, note, apply, includeFuzzy };
}

async function main() {
  const args = parseCliArgs(process.argv.slice(2));
  if (!args.file) {
    console.error('Usage: npx tsx scripts/import-promo-stock.ts --file <sheet.xlsx|sheet.csv> [--dry-run] [--apply] [--include-fuzzy]');
    process.exit(1);
  }
  const absFile = path.resolve(args.file);
  if (!fs.existsSync(absFile)) {
    console.error(`File not found: ${absFile}`);
    process.exit(1);
  }

  config({ path: path.resolve('.env.local') });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local.');
    process.exit(1);
  }

  const wb = XLSX.readFile(absFile);
  const sheetName = args.sheet || wb.SheetNames[0];
  const ws = wb.Sheets[sheetName];
  if (!ws) {
    console.error(`Sheet "${sheetName}" not found. Available: ${wb.SheetNames.join(', ')}`);
    process.exit(1);
  }
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: '' });
  const sheetRows = parsePromoSheetMatrix(matrix);
  if (sheetRows.length === 0) {
    console.error(`No valid product/qty rows found in "${sheetName}".`);
    process.exit(1);
  }

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: products, error } = await supabase
    .from('products')
    .select('id, sku_code, name, brand, is_active, is_promo, product_variants(id, variant_sku, color_name, promo_stock, is_active)')
    .eq('is_active', true);
  if (error) {
    console.error(`Failed to read catalogue from Supabase: ${error.message}`);
    process.exit(1);
  }

  const catalog: CatalogProductCandidate[] = ((products ?? []) as Array<Record<string, unknown>>).map((p) => ({
    id: String(p.id),
    sku_code: String(p.sku_code),
    name: String(p.name),
    brand: String(p.brand),
    is_active: p.is_active === true,
    is_promo: p.is_promo === true,
    variants: ((p.product_variants as Array<Record<string, unknown>> | null) ?? []).map((v) => ({
      id: String(v.id),
      variant_sku: String(v.variant_sku),
      color_name: String(v.color_name),
      promo_stock: typeof v.promo_stock === 'number' ? v.promo_stock : null,
      is_active: v.is_active === true,
    })),
  }));

  const outcomes = matchPromoImportRows(sheetRows, catalog);
  const exact = outcomes.filter((o): o is PromoMatchedOutcome => o.status === 'exact');
  const fuzzy = outcomes.filter((o): o is PromoMatchedOutcome => o.status === 'fuzzy');
  const ambiguous = outcomes.filter((o): o is PromoUnmatchedOutcome => o.status === 'ambiguous');
  const unmatched = outcomes.filter((o): o is PromoUnmatchedOutcome => o.status === 'unmatched');

  console.log(`\nINDFURN Promotions Stock Import (${args.apply ? 'APPLY' : 'DRY RUN'})`);
  console.log(`File: ${absFile} (sheet: "${sheetName}")`);
  console.log(`Parsed rows: ${sheetRows.length} | Exact: ${exact.length} | Fuzzy: ${fuzzy.length} | Ambiguous: ${ambiguous.length} | Unmatched: ${unmatched.length}\n`);

  if (exact.length) {
    console.log('--- MATCHED (EXACT) ---');
    for (const m of exact) {
      console.log(`  Row ${m.row.rowNum}: "${m.row.rawLabel}" -> ${m.product.name} · ${m.variant.color_name} [${m.variant.variant_sku}] | qty: ${m.variant.promo_stock ?? 'unset'} -> ${m.row.qty} (${m.via})`);
    }
    console.log('');
  }
  if (fuzzy.length) {
    console.log(`--- MATCHED (FUZZY — ${args.includeFuzzy ? 'WILL APPLY' : 'SKIPPED unless --include-fuzzy'}) ---`);
    for (const m of fuzzy) {
      console.log(`  Row ${m.row.rowNum} (${Math.round(m.score * 100)}%): "${m.row.rawLabel}" -> ${m.product.name} · ${m.variant.color_name} [${m.variant.variant_sku}] | qty: ${m.row.qty}`);
    }
    console.log('');
  }
  if (ambiguous.length) {
    console.log('--- AMBIGUOUS (NEEDS COLOUR OR SKU) ---');
    for (const m of ambiguous) {
      console.log(`  Row ${m.row.rowNum}: "${m.row.rawLabel}" (qty ${m.row.qty}) — ${m.reason}`);
    }
    console.log('');
  }
  if (unmatched.length) {
    console.log('--- UNMATCHED ---');
    for (const m of unmatched) {
      console.log(`  Row ${m.row.rowNum}: "${m.row.rawLabel}" (qty ${m.row.qty}) — ${m.reason}`);
    }
    console.log('');
  }

  const toApply = args.includeFuzzy ? [...exact, ...fuzzy] : exact;
  const byProduct = new Map<string, { product: CatalogProductCandidate; stocks: Record<string, number>; displayFloor: boolean | null }>();
  for (const m of toApply) {
    const existing = byProduct.get(m.product.id) ?? { product: m.product, stocks: {}, displayFloor: null };
    existing.stocks[m.variant.id] = (existing.stocks[m.variant.id] ?? 0) + m.row.qty;
    if (m.row.displayFloor !== null) existing.displayFloor = m.row.displayFloor;
    byProduct.set(m.product.id, existing);
  }
  const totalPieces = [...byProduct.values()].reduce(
    (sum, item) => sum + Object.values(item.stocks).reduce((s, n) => s + n, 0),
    0,
  );
  console.log(`Summary: ${byProduct.size} model(s), ${toApply.length} variant line(s), ${totalPieces} total piece(s) ready.\n`);

  if (!args.apply) {
    console.log('Dry run complete — NO changes were written. Re-run with --apply to write exact matches.');
    return;
  }

  let applied = 0;
  let failed = 0;
  for (const [productId, entry] of byProduct) {
    const { error: rpcErr } = await supabase.rpc('admin_set_promo_product', {
      p_product_id: productId,
      p_is_promo: true,
      p_variant_stocks: entry.stocks,
      p_note: `BULK_IMPORT:${args.note}`,
      p_display_floor: entry.displayFloor,
    });
    if (rpcErr) {
      failed += 1;
      console.error(`  FAIL ${entry.product.name} (${entry.product.sku_code}): ${rpcErr.message}`);
    } else {
      applied += 1;
    }
  }
  console.log(`Applied ${applied} model(s) to Promotions (${failed} failed).`);
  if (failed > 0) process.exit(1);
}

const isEntrypoint = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntrypoint) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
