/**
 * Can a dealer's password get anything out of Supabase directly, past the app? It signs in against Supabase Auth with the
 * public (anon) key, exactly what someone with developer tools could do, and checks that nothing comes back: such a session
 * is not registered to the dealer's phone, so the database treats it as nobody (030 / 031).
 *
 *   $env:DEALER_CODE = 'DL1001'; $env:DEALER_PASSWORD = '…'; npm run dealer:probe
 *
 * Use an ACTIVE, activated test dealer. Read-only: it selects, lists and calls read/gated functions, then signs out. It never
 * uses the service role key. Exit code 1 when anything is readable or a relation is missing (is 031 / 055 applied?).
 * "0 rows" proves nothing on a table that is empty, so run it once products and dealers exist.
 */
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

config({ path: '.env.local' });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const code = process.env.DEALER_CODE?.trim().toUpperCase();
const password = process.env.DEALER_PASSWORD;

const TABLES = [
  'products',
  'product_variants',
  'products_public',
  'product_variants_public',
  'products_mrp',
  'dealer_products',
  'dealer_variants',
  'dealer_pricing',
  'dealer_orgs',
  'dealer_invites',
  'dealer_terms_documents',
  'dealer_terms_acceptances',
  'dealer_catalogue_rules',
  'profiles',
  'customers',
  'customer_visits',
  'orders_quotes',
  'order_items',
  'app_settings',
  'staff_devices',
  'auth_device_sessions',
];
/** Columns that must not exist on the two dealer views at all. */
const FORBIDDEN_COLUMNS = ['dp_price', 'mrp_price', 'price_delta', 'markup_pct'];

let failures = 0;
function report(ok: boolean, what: string, detail: string) {
  if (!ok) failures += 1;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${what.padEnd(44)} ${detail}`);
}

const refused = (error: { code?: string; message: string }) => error.code === '42501' || /permission denied/i.test(error.message);

async function main() {
  if (!url || !anon) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or NEXT_PUBLIC_SUPABASE_ANON_KEY in .env.local');
  if (!code || !/^DL[0-9]{3,6}(-S[0-9]{1,2})?$/.test(code) || !password) {
    throw new Error('Set DEALER_CODE (for example DL1001) and DEALER_PASSWORD in the shell first.');
  }
  const client = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });

  const { error: signInError } = await client.auth.signInWithPassword({ email: `${code.toLowerCase()}@dealer.indfurn.local`, password });
  if (signInError) throw new Error(`Sign-in failed, so nothing was tested: ${signInError.message}`);
  console.log(`Signed in as ${code} straight against Supabase Auth (no registered phone).\n`);

  try {
    for (const table of TABLES) {
      const { data, error } = await client.from(table).select('*').limit(5);
      if (error) report(refused(error), `select ${table}`, refused(error) ? 'permission denied' : `${error.code ?? ''} ${error.message}`);
      else report(data.length === 0, `select ${table}`, `${data.length} rows`);
    }

    for (const view of ['dealer_products', 'dealer_variants']) {
      for (const column of FORBIDDEN_COLUMNS) {
        const { error } = await client.from(view).select(column).limit(1);
        // 42703 = the column does not exist.
        report(error?.code === '42703', `${view} has no ${column}`, error ? (error.code ?? error.message) : 'column can be selected');
      }
    }

    const context = await client.rpc('my_dealer_context');
    report(!context.error && context.data === null, 'my_dealer_context()', context.error ? context.error.message : context.data === null ? 'null' : 'returned data');

    const shape = await client.rpc('my_dealer_catalogue_shape');
    const shapeKeys = shape.data && typeof shape.data === 'object' && !Array.isArray(shape.data) ? Object.keys(shape.data).sort().join(',') : '';
    report(
      !shape.error && (shape.data === null || shapeKeys === 'brands,stamp'),
      'my_dealer_catalogue_shape()',
      shape.error ? shape.error.message : shape.data === null ? 'null' : `keys: ${shapeKeys}`,
    );

    const gatedCalls: { name: string; args?: Record<string, unknown> }[] = [
      { name: 'admin_list_dealers' },
      { name: 'dealer_list_team' },
      { name: 'admin_dealer_catalogue_index' },
      { name: 'admin_set_dealer_catalogue_access', args: { p_org: '00000000-0000-0000-0000-000000000000', p_access: { brands: ['GENERAL'] } } },
    ];
    for (const { name, args } of gatedCalls) {
      const { error } = await client.rpc(name, args);
      report(!!error && refused(error), `${name}()`, error ? (error.code ?? error.message) : 'returned data');
    }

    for (const folder of ['', 'products']) {
      const { data, error } = await client.storage.from('product-images').list(folder, { limit: 5 });
      report(!!error || data.length === 0, `storage list product-images/${folder}`, error ? 'refused' : `${data.length} entries`);
    }
  } finally {
    await client.auth.signOut({ scope: 'local' });
  }

  console.log(failures ? `\n${failures} check(s) failed.` : '\nAll checks passed: this password gets nothing outside the app.');
  if (failures) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
