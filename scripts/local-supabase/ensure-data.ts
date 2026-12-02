/**
 * Imports the real catalogue from products/ into a running local Supabase (once per change to that
 * folder), replacing the generated sample products, then makes sure the sample claim exists.
 * Called by dev:local and local:reset. Without a products/ folder the placeholder samples stay.
 */
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { buildStaffCardText } from '../../src/lib/auth/employee';
import { ANON_KEY, API_URL, DEV_USERS, IMPORT_CACHE_DIR, PRODUCTS_DIR, TEST_ID_CARD_PNG } from './config';
import { readState, writeState } from './db';
import { catalogueSignature, importRealProducts } from './real-products';
import { seedSampleCustomers } from './seed-customers';
import { SAMPLE_SKUS, ensureDeliveredOrderSample, ensureDevUsers, ensureLaunchSamples, seedSampleClaim } from './seed-dev';
import type { LocalSupabase } from './server';

/** Writes a scannable PNG of the IN1026 company ID card (multi-line text exactly as printed on the real cards). */
export async function writeTestIdCard(): Promise<string> {
  const u = DEV_USERS.find((d) => d.code === 'IN1026');
  if (!u) throw new Error('IN1026 is missing from DEV_USERS');
  const text = buildStaffCardText({
    full_name: u.name,
    employee_code: u.code,
    designation: u.designation,
    organisation: u.organisation,
    department: u.department,
    doj: u.doj,
    blood_group: u.blood_group,
    phone: u.phone,
    emergency_phone: u.emergency_phone,
  });
  fs.mkdirSync(path.dirname(TEST_ID_CARD_PNG), { recursive: true });
  await QRCode.toFile(TEST_ID_CARD_PNG, text, { errorCorrectionLevel: 'M', margin: 4, width: 760 });
  return TEST_ID_CARD_PNG;
}

export async function ensureRealProducts(sb: LocalSupabase, log: (m: string) => void = console.log): Promise<void> {
  await ensureDevUsers(sb.db);
  await writeTestIdCard();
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
  if (await seedSampleCustomers(sb.db)) log('Seeded 4 sample customers (healthy dealer, high-risk dealer, walk-in retail, architect).');
  if (await ensureDeliveredOrderSample(sb.db)) log('Seeded 1 delivered PI order for claim testing.');
  await seedSampleClaim(sb.db);
  await ensureLaunchSamples(sb.db);
}
