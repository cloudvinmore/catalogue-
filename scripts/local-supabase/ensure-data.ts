/**
 * Imports the real catalogue from products/ into a running local Supabase (once per change to that
 * folder), replacing the generated sample products, then makes sure the sample claim exists.
 * Called by dev:local and local:reset. Without a products/ folder the placeholder samples stay.
 */
import { ANON_KEY, API_URL, DEV_USERS, IMPORT_CACHE_DIR, PRODUCTS_DIR } from './config';
import { readState, writeState } from './db';
import { catalogueSignature, importRealProducts } from './real-products';
import { SAMPLE_SKUS, seedSampleClaim } from './seed-dev';
import type { LocalSupabase } from './server';

export async function ensureRealProducts(sb: LocalSupabase, log: (m: string) => void = console.log): Promise<void> {
  const sig = catalogueSignature(PRODUCTS_DIR);
  const state = readState();
  if (sig !== null && state.catalogue !== sig) {
    log('Importing the real catalogue from products/ (photos are compressed once, then cached)...');
    const admin = DEV_USERS[0];
    const res = await importRealProducts({
      root: PRODUCTS_DIR,
      supabaseUrl: API_URL,
      anonKey: ANON_KEY,
      employeeEmail: `${admin.code.toLowerCase()}@staff.indfurn.local`,
      password: admin.password,
      cacheDir: IMPORT_CACHE_DIR,
      removeSkus: [...SAMPLE_SKUS],
      log,
    });
    log(`Imported ${res.products} products, ${res.variants} colours, ${res.photos} photos (${(res.bytes / 1048576).toFixed(1)} MB).`);
    writeState({ ...readState(), catalogue: sig });
  }
  await seedSampleClaim(sb.db);
}
