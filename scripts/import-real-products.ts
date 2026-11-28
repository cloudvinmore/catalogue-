/**
 * npm run import:products [-- --dry-run] [-- --root <dir>]
 *
 * Imports the real catalogue from `products/` (brand/category folders of photos + the GENERAL price-list
 * PDF): products + colour variants, photos compressed to WebP and uploaded to the `product-images` bucket.
 * Works against whatever Supabase .env.local points at. For the local stand-in it signs in as EMP-001
 * automatically; for any other project set IMPORT_EMPLOYEE_CODE and IMPORT_PASSWORD (a super_admin).
 * Safe to re-run: SKUs are stable and photos are content-hashed.
 */
import path from 'node:path';
import { config } from 'dotenv';
import { DEV_USERS, ROOT } from './local-supabase/config';
import { importRealProducts, scanCatalogue } from './local-supabase/real-products';
import { SAMPLE_SKUS } from './local-supabase/seed-dev';

config({ path: '.env.local' });

async function main() {
  const args = process.argv.slice(2);
  const dryRun = args.includes('--dry-run');
  const rootArg = args.indexOf('--root');
  const root = path.resolve(rootArg >= 0 ? args[rootArg + 1] : path.join(ROOT, 'products'));

  if (dryRun) {
    const r = await scanCatalogue(root);
    const variants = r.products.reduce((n, p) => n + p.variants.length, 0);
    const photos = r.products.reduce((n, p) => n + p.variants.reduce((m, v) => m + v.images.length, 0), 0);
    for (const p of r.products) {
      console.log(`${p.sku.padEnd(30)} ${p.brand.padEnd(11)} ${p.category.padEnd(17)} ${p.name}  [${p.variants.map((v) => `${v.colour}×${v.images.length}`).join(', ')}]  DP ${p.dp}${p.priced ? '' : ' (placeholder)'}`);
    }
    console.log(`\n${r.products.length} products, ${variants} colour variants, ${photos} photos`);
    console.log(`${r.priceListHits} products priced from the PDF, ${r.unpriced.length} with placeholder prices (tag: price-tbc)`);
    if (r.duplicates.length) console.log(`Skipped duplicates:\n  ${r.duplicates.join('\n  ')}`);
    if (r.skipped.length) console.log(`Skipped files:\n  ${r.skipped.join('\n  ')}`);
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !anonKey) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local (npm run dev:local writes it).');
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url);
  const code = process.env.IMPORT_EMPLOYEE_CODE ?? (local ? DEV_USERS[0].code : '');
  const password = process.env.IMPORT_PASSWORD ?? (local ? DEV_USERS[0].password : '');
  if (!code || !password) throw new Error('For a non-local Supabase set IMPORT_EMPLOYEE_CODE and IMPORT_PASSWORD (a super_admin).');

  console.log(`Importing from ${root}\n  into ${url}`);
  const res = await importRealProducts({
    root,
    supabaseUrl: url,
    anonKey,
    employeeEmail: `${code.toLowerCase()}@staff.indfurn.local`,
    password,
    cacheDir: path.join(ROOT, '.local-supabase', 'import-cache'),
    removeSkus: local ? [...SAMPLE_SKUS] : [],
    log: (m) => console.log(m),
  });
  console.log(`\nDone: ${res.products} products, ${res.variants} variants, ${res.photos} photos (${(res.bytes / 1048576).toFixed(1)} MB as WebP).`);
}

main().catch((e) => {
  console.error(`\nImport failed: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
