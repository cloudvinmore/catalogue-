/**
 * Finds product photos in Supabase Storage that nothing in the database points at any more, and (only when told to) deletes them.
 *   npx tsx scripts/clean-orphan-photos.ts          dry run (the default): reads, prints count, size and samples, deletes NOTHING
 *   npx tsx scripts/clean-orphan-photos.ts --yes    deletes those files. A deleted file cannot be brought back.
 *
 * Scope: files under `products/` in the private `product-images` bucket. Home banners (`banners/`) are never looked at.
 * A file is kept when any of these names it: product_variants.images (every colour, hidden and discontinued ones too),
 * products.specs, order_items.image_snapshot (issued documents), mto_shades.swatch_path, product_update_requests (changes waiting
 * for approval) and app_settings. A file uploaded in the last 48 hours is kept too: it may belong to a form not saved yet.
 * A new column that stores a product photo path must be added to SOURCES, or its photos count as unused.
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local and never prints a key. The full list of files is
 * saved to .local-supabase/orphan-photos-<dry-run|deleted-timestamp>.txt (git-ignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

const BUCKET = 'product-images';
const ROOT = 'products';
const PAGE = 1000;
const MIN_AGE_MS = 48 * 60 * 60 * 1000;
const SAMPLE = 10;

/** `optional`: the table comes with a later migration; when it does not exist, nothing can be referenced from it. */
const SOURCES: { table: string; column: string; order: string; optional?: boolean }[] = [
  { table: 'product_variants', column: 'images', order: 'id' },
  { table: 'products', column: 'specs', order: 'id' },
  { table: 'order_items', column: 'image_snapshot', order: 'id' },
  { table: 'app_settings', column: 'value', order: 'key' },
  { table: 'mto_shades', column: 'swatch_path', order: 'id', optional: true },
  { table: 'product_update_requests', column: 'proposed_changes', order: 'id', optional: true },
];

type File = { path: string; size: number; createdAt: number };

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

/** Every file under a folder, sub-folders included (Storage lists one level at a time; a folder has no id). */
async function listFiles(db: Db, folder: string): Promise<File[]> {
  const files: File[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await db.storage.from(BUCKET).list(folder, { limit: PAGE, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) throw new Error(`Listing ${BUCKET}/${folder}: ${error.message}`);
    for (const entry of data) {
      const full = `${folder}/${entry.name}`;
      if (!entry.id) files.push(...(await listFiles(db, full)));
      else files.push({ path: full, size: Number(entry.metadata?.size) || 0, createdAt: Date.parse(entry.created_at ?? '') || Date.now() });
    }
    if (data.length < PAGE) return files;
  }
}

/** Every `products/...` path inside a value of any shape (a path, a list, JSON, or a full address holding one). */
function collect(value: unknown, into: Set<string>): void {
  if (typeof value === 'string') {
    const at = value.indexOf(`${ROOT}/`);
    if (at === -1) return;
    const found = value.slice(at).split('?')[0];
    into.add(found);
    try {
      into.add(decodeURIComponent(found));
    } catch {
      /* not an encoded address */
    }
  } else if (value && typeof value === 'object') {
    for (const inner of Object.values(value)) collect(inner, into);
  }
}

/** All references. Any read that fails stops the run: a half-read list would make live photos look unused. */
async function references(db: Db): Promise<Set<string>> {
  const found = new Set<string>();
  for (const { table, column, order, optional } of SOURCES) {
    for (let from = 0; ; ) {
      const { data, error } = await db.from(table).select(column).order(order).range(from, from + PAGE - 1);
      if (error) {
        if (optional && (error.code === 'PGRST205' || error.code === '42P01')) break;
        throw new Error(`Reading ${table}.${column}: ${error.message || error.code}. Nothing was deleted.`);
      }
      if (data.length === 0) break;
      for (const row of data) collect(row, found);
      from += data.length; // not PAGE: the project may return fewer rows than asked for
    }
  }
  return found;
}

const mb = (files: File[]) => (files.reduce((sum, f) => sum + f.size, 0) / 1024 / 1024).toFixed(1);

function parseArgs(argv: readonly string[]): { execute: boolean } {
  const unknown = argv.filter((a) => a !== '--yes' && a !== '--dry-run');
  if (unknown.length) throw new Error(`Unknown option "${unknown[0]}". Usage: npx tsx scripts/clean-orphan-photos.ts [--dry-run | --yes]`);
  if (argv.includes('--yes') && argv.includes('--dry-run')) throw new Error('Use --dry-run or --yes, not both.');
  return { execute: argv.includes('--yes') };
}

async function main() {
  const { execute } = parseArgs(process.argv.slice(2));
  const { db, host } = connect();
  console.log(`${execute ? 'DELETING' : 'Dry run'}: unused product photos in ${BUCKET}/${ROOT} on ${host}\n`);

  // Files first, references second: a photo saved between the two reads is then already referenced.
  const files = await listFiles(db, ROOT);
  const used = await references(db);
  const unused = files.filter((f) => !used.has(f.path));
  const recent = unused.filter((f) => Date.now() - f.createdAt < MIN_AGE_MS);
  const orphans = unused.filter((f) => Date.now() - f.createdAt >= MIN_AGE_MS);

  console.log(`Files stored:          ${files.length} (${mb(files)} MB)`);
  console.log(`In use:                ${files.length - unused.length}`);
  console.log(`Unused, under 48 h:    ${recent.length} (kept)`);
  console.log(`Unused (orphan) files: ${orphans.length} (${mb(orphans)} MB)`);
  if (files.length > 0 && unused.length === files.length) throw new Error('No stored photo is referenced at all, which cannot be right. Nothing was deleted.');
  if (orphans.length === 0) return console.log('\nNothing to clean up.');

  console.log(`\nSample:\n${orphans.slice(0, SAMPLE).map((f) => `  ${f.path}`).join('\n')}`);
  const list = path.resolve('.local-supabase', `orphan-photos-${execute ? `deleted-${new Date().toISOString().replace(/[:.]/g, '-')}` : 'dry-run'}.txt`);
  fs.mkdirSync(path.dirname(list), { recursive: true });
  fs.writeFileSync(list, `${orphans.map((f) => f.path).join('\n')}\n`);
  console.log(`\nFull list: ${list}`);

  if (!execute) return console.log('\nDry run finished. Nothing was deleted. To delete these files (this cannot be undone), run again with --yes.');

  let deleted = 0;
  for (let i = 0; i < orphans.length; i += 100) {
    const { data, error } = await db.storage.from(BUCKET).remove(orphans.slice(i, i + 100).map((f) => f.path));
    if (error) throw new Error(`Deleting: ${error.message}. ${deleted} file(s) were deleted before this.`);
    deleted += data.length;
  }
  console.log(`\nDeleted ${deleted} of ${orphans.length} file(s).`);
}

main().catch((e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
