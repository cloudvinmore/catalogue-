/**
 * Clears the DUMMY product details on the Supabase Cloud project, so the product pages can say "specifications are being updated"
 * (`SpecsUpdatingCard`) until the real ones are typed in on /admin/products/[id].
 *   npm run clear:dummy-specs                              dry run (the default): reads, audits, prints Before -> After, writes nothing
 *   npm run clear:dummy-specs -- --yes                     backs everything up, then clears description, manufacturer_info and every spec but availability
 *   [--exclude-skus SKU1,SKU2]   products to leave exactly as they are (for example one that already has real specs)
 *
 * Per product it sets ONLY:  description = null,  manufacturer_info = null,  specs = { availability } (or {} when none is stored).
 * It never touches prices, GST, names, SKUs, brands, categories, tags, photos, pieces per set, is_active, publish_status or
 * product_variants, and never inserts, deletes, hides or renames anything. The stored availability (Ready stock, Out of stock...)
 * is kept exactly as it is.
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local and never prints a key.
 * --yes first saves id, sku_code, name, specs, description and manufacturer_info of EVERY product to
 * .local-supabase/reset-backups/products-specs-before-<timestamp>.json (git-ignored), then updates one product at a time, oldest
 * first (so the catalogue's "most recently updated first" order among them stays as it was), and reads everything back to prove
 * that nothing else moved. A product edited in Cloud after it was read is skipped, never overwritten.
 * The report of a dry run is saved to .local-supabase/clear-specs-dry-run.txt.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

// ---------------------------------------------------------------------------------------------------------------------
// Types and small helpers
// ---------------------------------------------------------------------------------------------------------------------

type Row = Record<string, unknown>;
type Options = { execute: boolean; exclude: Set<string> };
type Plan = {
  id: string;
  sku: string;
  name: string;
  brand: string;
  status: string;
  active: boolean;
  updatedAt: string;
  specs: Record<string, unknown>;
  description: string | null;
  manufacturer: string | null;
  /** What specs becomes: only the stored availability. */
  keep: Record<string, unknown>;
  /** Another spelling of the availability key ("Availability "): left alone, reported. */
  oddAvailability: string[];
  excluded: boolean;
  /** True when something has to be cleared. */
  dirty: boolean;
  raw: Row;
};

const KEEP_KEY = 'availability';
const SAMPLE = 10;

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}~` : s);
const oneLine = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v)).replace(/\s+/g, ' ').trim();
const filled = (v: unknown) => v !== null && v !== undefined && String(v).trim() !== '';
const normKey = (k: string) => k.trim().toLowerCase();

function table(head: string[], rows: string[][], right: readonly number[] = []): string[] {
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const cell = (c: string, i: number) => (right.includes(i) ? c.padStart(width[i]) : c.padEnd(width[i]));
  const line = (r: readonly string[]) => r.map(cell).join('  ').trimEnd();
  return [line(head), width.map((w) => '-'.repeat(w)).join('  '), ...rows.map(line)];
}

const fingerprint = (rows: Row[]) =>
  createHash('sha256')
    .update(rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a], [b]) => a.localeCompare(b))))).sort().join('\n'))
    .digest('hex');

const sameJson = (a: unknown, b: unknown) => JSON.stringify(sortKeys(a ?? null)) === JSON.stringify(sortKeys(b ?? null));
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v as Row).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, sortKeys(x)]));
  return v;
}

function sameExcept(a: Row, b: Row, ignore: ReadonlySet<string>): boolean {
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!ignore.has(k) && !sameJson(a[k], b[k])) return false;
  return true;
}

function fail(what: string, error: { message?: string; code?: string } | null): never {
  throw new Error(`${what}: ${error?.message || error?.code || 'request failed'}`);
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

async function readAll(db: Db, tableName: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await db.from(tableName).select('*').order('id').range(rows.length, rows.length + 999);
    if (error) fail(`Reading ${tableName}`, error);
    if (!data.length) return rows;
    rows.push(...(data as Row[]));
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// The plan
// ---------------------------------------------------------------------------------------------------------------------

function toPlan(r: Row, exclude: ReadonlySet<string>): Plan {
  const specs = r.specs && typeof r.specs === 'object' && !Array.isArray(r.specs) ? (r.specs as Record<string, unknown>) : {};
  const sku = String(r.sku_code);
  const keep: Record<string, unknown> = filled(specs[KEEP_KEY]) ? { [KEEP_KEY]: specs[KEEP_KEY] } : {};
  const description = typeof r.description === 'string' ? r.description : null;
  const manufacturer = typeof r.manufacturer_info === 'string' ? r.manufacturer_info : null;
  const oddAvailability = Object.keys(specs).filter((k) => k !== KEEP_KEY && normKey(k) === KEEP_KEY && filled(specs[k]));
  return {
    id: String(r.id),
    sku,
    name: String(r.name),
    brand: String(r.brand),
    status: String(r.publish_status ?? ''),
    active: r.is_active === true,
    updatedAt: String(r.updated_at ?? ''),
    specs,
    description,
    manufacturer,
    keep,
    oddAvailability,
    excluded: exclude.has(sku.toUpperCase()),
    dirty: !sameJson(specs, keep) || r.description !== null || r.manufacturer_info !== null,
    raw: r,
  };
}

/** Products this run would change: dirty, not excluded, and without an odd availability spelling (those need a person). */
const willChange = (p: Plan) => p.dirty && !p.excluded && !p.oddAvailability.length;

function valueSummary(values: string[], top = 3): string {
  const counts = new Map<string, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const sorted = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return `${counts.size} distinct; ${sorted.slice(0, top).map(([v, n]) => `"${clip(v, 44)}" x${n}`).join(', ')}`;
}

function buildReport(o: Options, host: string, plans: Plan[], variants: Row[]): string[] {
  const L: string[] = [];
  const say = (s = '') => void L.push(s);
  const total = plans.length;
  const changing = plans.filter(willChange);
  const nothing = plans.filter((p) => !p.dirty && !p.excluded);
  const excluded = plans.filter((p) => p.excluded);
  const odd = plans.filter((p) => p.oddAvailability.length && !p.excluded);

  say(`Project: ${host}`);
  say(`Run:     ${o.execute ? 'WRITE (--yes)' : 'dry run. Nothing is written.'}${o.exclude.size ? `  [--exclude-skus: ${[...o.exclude].join(', ')}]` : ''}`);

  say('\nWHAT IS IN CLOUD NOW');
  const statusCount = new Map<string, number>();
  for (const p of plans) statusCount.set(`${p.status}${p.active ? '' : ' (switched off)'}`, (statusCount.get(`${p.status}${p.active ? '' : ' (switched off)'}`) ?? 0) + 1);
  say(`  Products ........................ ${total}   (${[...statusCount.entries()].map(([k, n]) => `${k} ${n}`).join(', ')})`);
  say(`  Colours (product_variants) ...... ${variants.length}   never touched`);
  const withDesc = plans.filter((p) => filled(p.description));
  const withMan = plans.filter((p) => filled(p.manufacturer));
  say(`  With a description .............. ${withDesc.length}   ${withDesc.length ? valueSummary(withDesc.map((p) => oneLine(p.description))) : ''}`);
  say(`  With manufacturer_info .......... ${withMan.length}   ${withMan.length ? valueSummary(withMan.map((p) => oneLine(p.manufacturer))) : ''}`);
  const keys = new Map<string, string[]>();
  for (const p of plans) for (const [k, v] of Object.entries(p.specs)) if (filled(v)) keys.set(k, [...(keys.get(k) ?? []), oneLine(v)]);
  say(`  specs keys with a value (${keys.size}):`);
  const keyRows = [...keys.entries()]
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
    .map(([k, vals]) => [k === KEEP_KEY ? `${k}  (KEPT)` : k, String(vals.length), valueSummary(vals)]);
  if (keyRows.length) for (const l of table(['key', 'products', 'values'], keyRows, [1])) say(`    ${l}`);
  else say('    none');
  const empties = plans.filter((p) => Object.values(p.specs).some((v) => !filled(v))).length;
  if (empties) say(`  ${empties} product(s) also hold a spec key with an empty value (cleared too).`);
  const avail = new Map<string, number>();
  for (const p of plans) {
    const v = filled(p.specs[KEEP_KEY]) ? String(p.specs[KEEP_KEY]) : '(not set)';
    avail.set(v, (avail.get(v) ?? 0) + 1);
  }
  say(`  availability, kept as it is ..... ${[...avail.entries()].sort((a, b) => b[1] - a[1]).map(([k, n]) => `${k} ${n}`).join(', ')}`);

  say('\nTHIS RUN');
  say(`  Products that will be cleared ... ${changing.length}`);
  say(`  Already clean (nothing to do) ... ${nothing.length}`);
  say(`  Excluded by --exclude-skus ...... ${excluded.length}${excluded.length ? `   (${excluded.map((p) => p.sku).join(', ')})` : ''}`);
  say(`  Skipped, odd availability key ... ${odd.length}${odd.length ? `   (${odd.map((p) => `${p.sku}: "${p.oddAvailability.join('", "')}"`).join('; ')}). A person decides these.` : ''}`);
  say(`  Check: ${changing.length} + ${nothing.length} + ${excluded.length} + ${odd.length} = ${changing.length + nothing.length + excluded.length + odd.length} (products ${total})`);
  const notLive = changing.filter((p) => p.status !== 'PUBLISHED' || !p.active);
  if (notLive.length) {
    say(`\n  NOTE: ${notLive.length} product(s) that would be cleared are not live (a hidden, pending or switched-off product may hold real`);
    say('  details a person typed). Check them, and pass --exclude-skus for any you want to keep:');
    for (const p of notLive) say(`    ${p.sku}  ${p.status}${p.active ? '' : ' / switched off'}  ${clip(p.name, 40)}`);
  }

  // Before -> After, spread across the SKU-sorted list so it is not just one brand.
  const sorted = [...changing].sort((a, b) => a.sku.localeCompare(b.sku));
  const step = Math.max(1, Math.floor(sorted.length / SAMPLE));
  const sample = sorted.filter((_, i) => i % step === 0).slice(0, SAMPLE);
  say(`\nBEFORE -> AFTER (${sample.length} of ${changing.length}, spread across the SKU list)`);
  for (const p of sample) {
    say(`  ${p.sku}  ${clip(p.name, 46)}  [${p.brand}]`);
    say(`    before  description: ${p.description ? `"${clip(oneLine(p.description), 90)}"` : 'null'}`);
    say(`            manufacturer_info: ${p.manufacturer ? `"${clip(oneLine(p.manufacturer), 70)}"` : 'null'}`);
    say(`            specs: ${clip(JSON.stringify(p.specs), 150)}`);
    say(`    after   description: null   manufacturer_info: null   specs: ${JSON.stringify(p.keep)}`);
  }

  say('\nSAFETY');
  say(`  Writes only description, manufacturer_info and specs (and the updated_at a database trigger stamps) on ${changing.length} product(s).`);
  say('  Prices, GST, names, SKUs, brands, categories, tags, photos, pieces per set, is_active, publish_status and product_variants are never written.');
  say('  Updated rows get a new updated_at, so they move above any product this run leaves alone; among themselves their order is kept.');
  return L;
}

// ---------------------------------------------------------------------------------------------------------------------
// Writing
// ---------------------------------------------------------------------------------------------------------------------

async function apply(db: Db, host: string, o: Options, plans: Plan[], rows: Row[], variants: Row[], say: (s?: string) => void): Promise<boolean> {
  const todo = plans.filter(willChange);
  if (!todo.length) {
    say('\nNothing to clear: every product is already clean, excluded or needs a person.');
    return true;
  }
  const ts = stamp();
  say('\n1. Backup');
  const dir = path.resolve('.local-supabase', 'reset-backups');
  fs.mkdirSync(dir, { recursive: true });
  const backup = path.join(dir, `products-specs-before-${ts}.json`);
  fs.writeFileSync(
    backup,
    JSON.stringify(
      {
        takenAt: new Date().toISOString(),
        project: host,
        options: { exclude: [...o.exclude] },
        products: rows.map((r) => ({ id: r.id, sku_code: r.sku_code, name: r.name, specs: r.specs, description: r.description, manufacturer_info: r.manufacturer_info })),
        planned: todo.map((p) => ({ id: p.id, sku: p.sku, after: { description: null, manufacturer_info: null, specs: p.keep } })),
      },
      null,
      2,
    ),
    { mode: 0o600 },
  );
  say(`  id, sku_code, name, specs, description and manufacturer_info of all ${rows.length} products: ${backup}`);

  // Oldest first, so the catalogue's "most recently updated first" order among these products stays as it was.
  const order = [...todo].sort((x, y) => x.updatedAt.localeCompare(y.updatedAt) || x.sku.localeCompare(y.sku));
  say(`\n2. Clear ${order.length} product(s), one at a time`);
  const stale: string[] = [];
  let done = 0;
  for (const p of order) {
    // Only if the row is still as it was read: a person who edited it meanwhile (the trigger moves updated_at) is never overwritten.
    const { data, error } = await db
      .from('products')
      .update({ description: null, manufacturer_info: null, specs: p.keep })
      .eq('id', p.id)
      .eq('updated_at', p.updatedAt)
      .select('id');
    if (error) throw new Error(`Updating ${p.sku} failed after ${done} product(s): ${error.message}. The backup is ${backup}. Fix the cause and run again: finished products are skipped.`);
    if (!data?.length) stale.push(p.sku);
    else done++;
    if ((done + stale.length) % 25 === 0 || done + stale.length === order.length) say(`  ${done + stale.length}/${order.length}`);
  }
  if (stale.length) say(`  SKIPPED, the product changed in Cloud after it was read: ${stale.join(', ')}. Run the dry run again.`);

  say('\n3. Verification, read back from Cloud');
  let ok = stale.length === 0;
  const check = (pass: boolean, label: string) => {
    if (!pass) ok = false;
    say(`  ${pass ? 'PASS' : 'FAIL'}  ${label}`);
  };
  const afterRows = await readAll(db, 'products');
  const afterVariants = await readAll(db, 'product_variants');
  const after = new Map(afterRows.map((r) => [String(r.id), r]));
  const written = order.filter((p) => !stale.includes(p.sku));
  const writtenIds = new Set(written.map((p) => p.id));
  check(afterRows.length === rows.length, `product count unchanged (${rows.length} before, ${afterRows.length} now)`);
  const unchangedCleared = written.filter((p) => {
    const r = after.get(p.id);
    return !r || r.description !== null || r.manufacturer_info !== null || !sameJson(r.specs, p.keep);
  });
  check(!unchangedCleared.length, `every cleared product has description null, manufacturer_info null and specs = its availability only (${written.length} checked)${unchangedCleared.length ? `: ${unchangedCleared.map((p) => p.sku).join(', ')}` : ''}`);
  const pricesMoved = rows.filter((r) => {
    const a = after.get(String(r.id));
    return !a || !sameJson(a.dp_price, r.dp_price) || !sameJson(a.mrp_price, r.mrp_price) || !sameJson(a.gst_rate, r.gst_rate);
  });
  check(!pricesMoved.length, `dp_price, mrp_price and gst_rate unchanged on all ${rows.length} products${pricesMoved.length ? `: ${pricesMoved.map((r) => String(r.sku_code)).join(', ')}` : ''}`);
  const availOf = (r: Row | undefined) => {
    const v = (r?.specs as Row | null | undefined)?.[KEEP_KEY];
    return filled(v) ? String(v) : null;
  };
  const availMoved = rows.filter((r) => availOf(r) !== availOf(after.get(String(r.id))));
  check(!availMoved.length, `availability (incl. every "Out of stock") unchanged on all ${rows.length} products${availMoved.length ? `: ${availMoved.map((r) => String(r.sku_code)).join(', ')}` : ''}`);
  const moved = rows.filter((r) => {
    const a = after.get(String(r.id));
    return !a || !sameExcept(r, a, writtenIds.has(String(r.id)) ? new Set(['specs', 'description', 'manufacturer_info', 'updated_at']) : new Set<string>());
  });
  check(!moved.length, `nothing but specs, description, manufacturer_info and updated_at changed on any product; products not cleared are identical${moved.length ? `: ${moved.map((r) => String(r.sku_code)).join(', ')}` : ''}`);
  check(afterVariants.length === variants.length && fingerprint(afterVariants) === fingerprint(variants), `product_variants unchanged, photos and price differences included (${variants.length} colours)`);
  if (ok) say(`\nDone. ${done} product(s) cleared. To undo, the old values are in ${backup}.`);
  return ok;
}

// ---------------------------------------------------------------------------------------------------------------------

function parseArgs(argv: readonly string[]): Options {
  let execute = false;
  let dryRun = false;
  const exclude = new Set<string>();
  const usage = 'Usage: npx tsx scripts/clear-dummy-product-specs.ts [--dry-run | --yes] [--exclude-skus SKU1,SKU2]';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') execute = true;
    else if (a === '--dry-run') dryRun = true;
    else if (a === '--exclude-skus') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error(`--exclude-skus needs a comma-separated list. ${usage}`);
      for (const s of v.split(',').map((x) => x.trim().toUpperCase()).filter(Boolean)) exclude.add(s);
    } else throw new Error(`Unknown option "${a}". ${usage}`);
  }
  if (execute && dryRun) throw new Error('Use --dry-run or --yes, not both.');
  return { execute, exclude };
}

async function main() {
  const o = parseArgs(process.argv.slice(2));
  const out: string[] = [];
  const say = (s = '') => {
    out.push(s);
    console.log(s);
  };

  const { db, host } = connect();
  const rows = await readAll(db, 'products');
  const variants = await readAll(db, 'product_variants');
  const known = new Set(rows.map((r) => String(r.sku_code).toUpperCase()));
  const unknown = [...o.exclude].filter((s) => !known.has(s));
  if (unknown.length) throw new Error(`--exclude-skus names SKU(s) that do not exist: ${unknown.join(', ')}. Nothing was touched.`);
  const plans = rows.map((r) => toPlan(r, o.exclude));

  for (const l of buildReport(o, host, plans, variants)) say(l);

  const reportFile = path.resolve('.local-supabase', o.execute ? `clear-specs-applied-${stamp()}.txt` : 'clear-specs-dry-run.txt');
  const save = () => {
    fs.mkdirSync(path.dirname(reportFile), { recursive: true });
    fs.writeFileSync(reportFile, `${out.join('\n')}\n`, { mode: 0o600 });
    console.log(`\nReport saved: ${reportFile}`);
  };

  if (!o.execute) {
    // Read-only proof that the "still as it was read" guard of --yes matches rows in Cloud (a format mismatch would skip every product).
    const probe = plans.filter(willChange).slice(0, 3);
    if (probe.length) {
      let matched = 0;
      for (const p of probe) {
        const { data, error } = await db.from('products').select('id').eq('id', p.id).eq('updated_at', p.updatedAt);
        if (error) fail('Guard check', error);
        if (data?.length === 1) matched++;
      }
      say(`\nGuard check (read-only): the updated_at guard matched ${matched} of ${probe.length} sampled products${matched === probe.length ? '. PASS' : '. FAIL: --yes would skip products'}.`);
      if (matched !== probe.length) process.exitCode = 1;
    }
    say('\nDry run finished. Nothing was written.');
    const flags = o.exclude.size ? `--exclude-skus ${[...o.exclude].join(',')} ` : '';
    say(`To clear these once you have checked the audit above:\n  npx tsx scripts/clear-dummy-product-specs.ts ${flags}--yes`);
    save();
    return;
  }
  try {
    const ok = await apply(db, host, o, plans, rows, variants, say);
    if (!ok) process.exitCode = 1;
  } finally {
    save();
  }
}

main().catch((e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
