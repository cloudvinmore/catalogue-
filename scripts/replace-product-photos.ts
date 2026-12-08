/**
 * One-off: swap the live product photos (made from `products/`) for the edited set in `products-minimal/clean/`.
 * Changes photos only: no product, price, description, spec, order, staff, setting or banner is written.
 *
 *   npx tsx scripts/replace-product-photos.ts               dry run (default): reads only, changes nothing
 *   npx tsx scripts/replace-product-photos.ts --apply       upload the new photos and link them (deletes nothing)
 *   npx tsx scripts/replace-product-photos.ts --delete-old  after checking the app: delete the replaced files
 *
 * --apply and --delete-old sign in as the owner (IMPORT_EMPLOYEE_CODE / IMPORT_PASSWORD in the shell), so RLS and the
 * `update_variant_media` function apply. The dry run needs no password: it only reads, with the service role key.
 * An old file that an order line still shows (`order_items.image_snapshot`) is never deleted. Safe to re-run.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from 'dotenv';
import { ROOT } from './local-supabase/config';
import { scanCatalogue, toWebp } from './local-supabase/real-products';

config({ path: '.env.local' });

const OLD_ROOT = path.join(ROOT, 'products');
const NEW_ROOT = path.join(ROOT, 'products-minimal', 'clean');
const BUCKET = 'product-images';

/** Edited photos judged worse than the current one: the current photo stays. */
const REJECTED = new Set([
  'GENERAL/CAFTERIA CHAIR/bora arm cofee.jpeg',
  'GENERAL/CAFTERIA CHAIR/nordic white.jpg',
  'GENERAL/CAFTERIA CHAIR/stanly black.jpeg',
  'VESLA/LOUNGE CHAIR/nexo--m.jpg',
]);
/** Dimension drawings to add as a last photo, on the colour that holds the named photo. */
const EXTRAS: { file: string; beside: string }[] = [
  { file: 'VESLA/LOUNGE CHAIR/signature.jpg-t-dimensions.jpg', beside: 'VESLA/LOUNGE CHAIR/signature.jpg-t.jpg' },
  { file: 'WONTERWUD/LOUNGE CHAIR/yabu-m-dimensions.jpg', beside: 'WONTERWUD/LOUNGE CHAIR/yabu-m.jpg' },
  { file: 'WONTERWUD/LOUNGE CHAIR/zoren-m-dimensions.jpg', beside: 'WONTERWUD/LOUNGE CHAIR/zoren-m.jpg' },
];

type Variant = { id: string; variant_sku: string; images: string[] };
type Upload = { name: string; body: Buffer };
type Change = { variant: Variant; images: string[]; replaced: number; added: number };

const hashName = (prefix: string, body: Buffer) => `${prefix}${createHash('sha1').update(body).digest('hex').slice(0, 12)}.webp`;

async function readAll<T>(db: SupabaseClient, table: string, columns: string): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from(table).select(columns).order('id').range(from, from + 999);
    if (error) throw new Error(`Reading ${table} failed: ${error.message}`);
    rows.push(...(data as T[]));
    if (data.length < 1000) return rows;
  }
}

async function connect(write: boolean): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  if (!/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/.test(url)) throw new Error('.env.local does not point at Supabase Cloud. Stopping.');
  const key = write ? process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY : process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error('A Supabase key is missing from .env.local.');
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  if (!write) return db;
  const code = process.env.IMPORT_EMPLOYEE_CODE;
  const password = process.env.IMPORT_PASSWORD;
  if (!code || !password) throw new Error('Set IMPORT_EMPLOYEE_CODE and IMPORT_PASSWORD (the owner) in this shell first.');
  const { data, error } = await db.auth.signInWithPassword({ email: `${code.toLowerCase()}@staff.indfurn.local`, password });
  if (error) throw new Error(`Sign-in failed: ${error.message}`);
  const { data: me } = await db.from('profiles').select('role').eq('id', data.user.id).single();
  // The owner only: --delete-old must see every order line before it removes anything.
  if (me?.role !== 'super_admin') throw new Error('Only the owner account may run this.');
  return db;
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== '--apply' && a !== '--delete-old');
  if (unknown.length || args.length > 1) throw new Error('Use no flag (dry run), --apply, or --delete-old.');
  const apply = args[0] === '--apply';
  const deleteOld = args[0] === '--delete-old';

  for (const rel of [...REJECTED, ...EXTRAS.flatMap((e) => [e.file, e.beside])]) {
    if (!fs.existsSync(path.join(NEW_ROOT, rel))) throw new Error(`Expected file is missing: products-minimal/clean/${rel}`);
  }

  const db = await connect(apply || deleteOld);
  const variants = await readAll<Variant>(db, 'product_variants', 'id, variant_sku, images');
  const bySku = new Map(variants.map((v) => [v.variant_sku, v]));
  const orderPhotos = new Set((await readAll<{ image_snapshot: string | null }>(db, 'order_items', 'image_snapshot')).map((i) => i.image_snapshot));

  const scan = await scanCatalogue(OLD_ROOT);
  const uploads: Upload[] = [];
  const changes: Change[] = [];
  const oldPaths: { old: string; next: string; variant: string }[] = [];
  const problems: string[] = [];
  let kept = 0;
  let done = 0;
  let notReady = 0;

  for (const product of scan.products) {
    for (const parsed of product.variants) {
      const variant = bySku.get(parsed.sku);
      if (!variant) {
        problems.push(`${parsed.sku}: colour not found in Cloud`);
        continue;
      }
      const prefix = `products/${product.sku}/${parsed.sku}/`;
      const images = [...variant.images];
      let replaced = 0;
      let added = 0;
      for (const img of parsed.images) {
        const old = hashName(prefix, await toWebp(img.abs));
        const at = images.indexOf(old);
        if (REJECTED.has(img.rel)) {
          kept++;
          continue;
        }
        const body = await toWebp(path.join(NEW_ROOT, img.rel));
        const next = hashName(prefix, body);
        oldPaths.push({ old, next, variant: parsed.sku });
        if (at >= 0) {
          images[at] = next;
          uploads.push({ name: next, body });
          replaced++;
        } else if (images.includes(next)) done++;
        else problems.push(`${parsed.sku}: the live photo for ${img.rel} was changed in the app, left alone`);
      }
      for (const extra of EXTRAS.filter((e) => parsed.images.some((i) => i.rel === e.beside))) {
        const body = await toWebp(path.join(NEW_ROOT, extra.file));
        const next = hashName(prefix, body);
        if (images.includes(next)) done++;
        else if (images.length >= 10) problems.push(`${parsed.sku}: already has 10 photos, drawing not added`);
        else {
          images.push(next);
          uploads.push({ name: next, body });
          added++;
        }
      }
      if (replaced || added) changes.push({ variant, images, replaced, added });
    }
  }

  // Old files that may go: replaced already (or about to be), and shown by no order line.
  const linkedAfter = new Set(variants.flatMap((v) => changes.find((c) => c.variant.id === v.id)?.images ?? v.images));
  const deletable: string[] = [];
  const heldByOrders: string[] = [];
  for (const { old, next } of oldPaths) {
    if (old === next || linkedAfter.has(old)) continue;
    if (!linkedAfter.has(next)) notReady++;
    else if (orderPhotos.has(old)) heldByOrders.push(old);
    else deletable.push(old);
  }

  const sum = (f: (c: Change) => number) => changes.reduce((n, c) => n + f(c), 0);
  const mib = (uploads.reduce((n, u) => n + u.body.length, 0) / 1048576).toFixed(1);
  console.log(`Photos to replace:       ${sum((c) => c.replaced)}`);
  console.log(`Drawings to add:         ${sum((c) => c.added)}`);
  console.log(`Colours updated:         ${changes.length} of ${variants.length}`);
  console.log(`Upload size (WebP):      ${mib} MiB, largest ${Math.round(Math.max(0, ...uploads.map((u) => u.body.length)) / 1024)} KB`);
  console.log(`Kept (rejected edits):   ${kept}`);
  console.log(`Already done:            ${done}`);
  console.log(`Old files to delete:     ${deletable.length}  (only with --delete-old)`);
  console.log(`Old files kept (orders): ${heldByOrders.length}`);
  for (const p of heldByOrders) console.log(`  ${p.split('/')[2]}`);
  if (notReady) console.log(`Old files not yet replaced: ${notReady}`);
  console.log(problems.length ? `Problems:\n  ${problems.join('\n  ')}` : 'Problems:                none');

  if (!apply && !deleteOld) {
    console.log('\nDry run: nothing was changed.');
    return;
  }

  if (apply) {
    const backupDir = path.join(ROOT, '.local-supabase', 'photo-backups');
    fs.mkdirSync(backupDir, { recursive: true });
    const backup = path.join(backupDir, `variant-images-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(backup, JSON.stringify(variants, null, 2));
    console.log(`\nPrevious photo lists saved to ${backup}`);

    // Every upload finishes before any colour is re-linked, so a failure leaves the catalogue as it was.
    for (const [i, u] of uploads.entries()) {
      const { error } = await db.storage.from(BUCKET).upload(u.name, u.body, { contentType: 'image/webp', cacheControl: '31536000', upsert: true });
      if (error) throw new Error(`Upload failed (${u.name}): ${error.message}. No colour has been changed; run --apply again.`);
      if ((i + 1) % 50 === 0 || i + 1 === uploads.length) console.log(`  uploaded ${i + 1}/${uploads.length}`);
    }
    for (const [i, c] of changes.entries()) {
      const { error } = await db.rpc('update_variant_media', { p_variant_id: c.variant.id, p_images: c.images, p_is_hero: false });
      if (error) throw new Error(`Linking ${c.variant.variant_sku} failed: ${error.message}. ${i} colours are done; run --apply again.`);
    }
    console.log(`Linked ${changes.length} colours. Nothing was deleted. Check the app, then run --delete-old.`);
  } else {
    if (changes.length) throw new Error('Some photos are not replaced yet. Run --apply first. Nothing was deleted.');
    // Ask the database again which of these no colour uses, hidden colours included.
    const { data: unused, error } = await db.rpc('unreferenced_product_images', { p_paths: deletable });
    if (error) throw new Error(`Could not check the old files: ${error.message}`);
    const remove = unused as string[];
    let removed = 0;
    for (let i = 0; i < remove.length; i += 100) {
      const { data, error: failed } = await db.storage.from(BUCKET).remove(remove.slice(i, i + 100));
      if (failed) throw new Error(`Delete failed after ${removed} files: ${failed.message}`);
      removed += data.length;
    }
    console.log(`\nDeleted ${removed} old files.`);
  }
  await db.auth.signOut();
}

main().catch((e) => {
  console.error(`\n${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
