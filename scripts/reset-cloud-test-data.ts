/**
 * Removes the test data from the Supabase Cloud project before real use. Products and internal staff stay.
 *   npx tsx scripts/reset-cloud-test-data.ts             preview only (same as --dry-run): reads, deletes nothing
 *   npx tsx scripts/reset-cloud-test-data.ts --yes       deletes, after saving the rows to .local-supabase/reset-backups/
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local and never prints a key.
 *
 * Two kinds of row are protected by the database from the service role itself: locked PIs (trigger) and accepted
 * dealer agreements (append-only trigger, no delete grant). While any exist, --yes deletes NOTHING and prints the
 * SQL to run once in the Supabase SQL Editor first (scripts/reset-cloud-test-data.sql).
 *
 * Never touched: products, product_variants, app_settings (hero banners live there), every internal profile and
 * login (retired ones included), and every bucket except complaint-media.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

config({ path: '.env.local', quiet: true });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

const DEALER_ROLES = ['dealer_owner', 'dealer_staff'];
const DEALER_EMAIL = '@dealer.indfurn.local';
const INTERNAL_ROLES = [
  'super_admin', 'manager', 'sales_staff', 'marketing_staff', 'ops_staff',
  'warehouse_staff', 'production_staff', 'accounts_staff', 'security_staff',
];
const LOCKED = ['PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID'];
const MEDIA_BUCKET = 'complaint-media';
const SEQUENCES = ['CMP', 'DL', 'PI', 'LB'];

/**
 * Emptied completely, in this order: rows that point at others go first. `key` is a NOT NULL column, used as the
 * "every row" filter PostgREST insists on. order_items has no delete of its own: it goes with its order (deleting
 * lines of an issued quotation directly is refused by a trigger).
 */
const WIPE: { table: string; key: string; cascadeOnly?: boolean; legacy?: boolean }[] = [
  { table: 'payment_links', key: 'order_id', legacy: true },
  { table: 'order_payments', key: 'order_id', legacy: true },
  { table: 'despatch_passes', key: 'order_id', legacy: true },
  { table: 'order_items', key: 'order_id', cascadeOnly: true },
  { table: 'orders_quotes', key: 'id' },
  { table: 'customer_followups', key: 'customer_id' },
  { table: 'customer_visits', key: 'customer_id' },
  { table: 'lookbook_shares', key: 'id' },
  { table: 'user_notifications', key: 'profile_id' },
  { table: 'dealer_enquiries', key: 'dealer_org_id' },
  { table: 'complaint_tasks', key: 'complaint_id' },
  { table: 'complaint_returns', key: 'complaint_id' },
  { table: 'complaint_decisions', key: 'complaint_id' },
  { table: 'complaint_inspections', key: 'complaint_id' },
  { table: 'dealer_complaints', key: 'id' },
  { table: 'dealer_invites', key: 'id' },
  { table: 'dealer_catalogue_rules', key: 'dealer_org_id' },
  { table: 'dealer_pricing', key: 'dealer_org_id' },
  { table: 'customers', key: 'id' },
];

const PRE_STEP_FILE = join('scripts', 'reset-cloud-test-data.sql');

type ApiError = { message: string; code?: string } | null;

function fail(what: string, error: ApiError): never {
  throw new Error(`${what}: ${error?.message || error?.code || 'request failed'}`);
}

/** null = the table does not exist on this project. Any other problem stops the run. */
async function count(table: string): Promise<number | null> {
  const res = await db.from(table).select('*', { count: 'exact', head: true });
  if (!res.error && res.count !== null) return res.count;
  // A HEAD request carries no error body, so ask again to learn why.
  const probe = await db.from(table).select('*', { count: 'exact' }).limit(1);
  if (!probe.error && probe.count !== null) return probe.count;
  if (probe.error && ['42P01', 'PGRST205'].includes(probe.error.code)) return null;
  fail(`Counting ${table}`, probe.error);
}

async function readAll(table: string): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  for (;;) {
    const { data, error } = await db.from(table).select('*').range(rows.length, rows.length + 999);
    if (error) fail(`Reading ${table}`, error);
    if (!data.length) return rows;
    rows.push(...(data as Record<string, unknown>[]));
  }
}

async function listFiles(bucket: string, prefix = ''): Promise<string[]> {
  const files: string[] = [];
  for (let offset = 0; ; ) {
    const { data, error } = await db.storage.from(bucket).list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) fail(`Listing ${bucket}/${prefix}`, error);
    if (!data.length) return files;
    for (const entry of data) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) files.push(...(await listFiles(bucket, path)));
      else files.push(path);
    }
    offset += data.length;
  }
}

async function listAuthUsers() {
  const users: { id: string; email: string }[] = [];
  for (let page = 1; ; page += 1) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail('Listing logins', error);
    if (!data.users.length) return users;
    users.push(...data.users.map((u) => ({ id: u.id, email: (u.email ?? '').toLowerCase() })));
  }
}

async function survey() {
  const profiles = (await readAll('profiles').catch(async () => {
    // profiles is column-granted to signed-in users; the service role can name the two columns it needs.
    const { data, error } = await db.from('profiles').select('id, role').limit(10000);
    if (error) fail('Reading profiles', error);
    return data as Record<string, unknown>[];
  })) as { id: string; role: string }[];

  const unknownRoles = [...new Set(profiles.map((p) => p.role))].filter((r) => !INTERNAL_ROLES.includes(r) && !DEALER_ROLES.includes(r));
  if (unknownRoles.length) throw new Error(`Unrecognised role(s) on profiles: ${unknownRoles.join(', ')}. Nothing was touched.`);

  const roleOf = new Map(profiles.map((p) => [p.id, p.role]));
  const dealerProfileIds = profiles.filter((p) => DEALER_ROLES.includes(p.role)).map((p) => p.id);
  const users = await listAuthUsers();
  // A dealer login = its profile says so, or it has a dealer address and no profile at all (an abandoned registration).
  const dealerUserIds = users
    .filter((u) => (roleOf.has(u.id) ? DEALER_ROLES.includes(roleOf.get(u.id)!) : u.email.endsWith(DEALER_EMAIL)))
    .map((u) => u.id);
  const internal = profiles.filter((p) => INTERNAL_ROLES.includes(p.role));

  const wipe = new Map<string, number | null>();
  for (const t of WIPE) wipe.set(t.table, await count(t.table));

  const locked = await db.from('orders_quotes').select('id', { count: 'exact' }).in('status', LOCKED).limit(1);
  if (locked.error || locked.count === null) fail('Counting locked PIs', locked.error);

  const seq = await db.from('doc_sequences').select('prefix, year, last_value').in('prefix', SEQUENCES).order('prefix');
  if (seq.error) fail('Reading doc_sequences', seq.error);

  return {
    wipe,
    lockedPis: locked.count,
    acceptances: (await count('dealer_terms_acceptances')) ?? 0,
    dealerOrgs: (await count('dealer_orgs')) ?? 0,
    dealerProfileIds,
    dealerUserIds,
    mediaFiles: await listFiles(MEDIA_BUCKET),
    sequences: seq.data as { prefix: string; year: number; last_value: number }[],
    kept: {
      products: (await count('products')) ?? 0,
      product_variants: (await count('product_variants')) ?? 0,
      app_settings: (await count('app_settings')) ?? 0,
      'internal staff profiles': internal.length,
      'internal staff logins': users.filter((u) => INTERNAL_ROLES.includes(roleOf.get(u.id) ?? '')).length,
      'staff-avatars files': (await listFiles('staff-avatars')).length,
    } as Record<string, number>,
    keptByRole: INTERNAL_ROLES.map((r) => [r, internal.filter((p) => p.role === r).length] as const).filter(([, n]) => n > 0),
    unclassifiedLogins: users.filter((u) => !roleOf.has(u.id) && !u.email.endsWith(DEALER_EMAIL)).length,
  };
}

type Survey = Awaited<ReturnType<typeof survey>>;

function line(label: string, value: string | number) {
  console.log(`  ${label.padEnd(34)} ${String(value).padStart(6)}`);
}

function print(s: Survey) {
  console.log('\nWould delete');
  for (const t of WIPE) {
    const n = s.wipe.get(t.table);
    line(t.table, n === null || n === undefined ? 'no table' : n);
  }
  line('dealer_terms_acceptances', s.acceptances);
  line('dealer_orgs', s.dealerOrgs);
  line('dealer profiles', s.dealerProfileIds.length);
  line('dealer logins (Supabase Auth)', s.dealerUserIds.length);
  line(`files in ${MEDIA_BUCKET}`, s.mediaFiles.length);

  console.log('\nWould reset to 0');
  if (!s.sequences.length) console.log(`  (no counters yet for ${SEQUENCES.join(', ')})`);
  for (const q of s.sequences) line(`${q.prefix}${q.year ? ` ${q.year}` : ''}`, `${q.last_value} -> 0`);

  console.log('\nPreserved (0 touched)');
  for (const [label, n] of Object.entries(s.kept)) line(label, n);
  for (const [role, n] of s.keptByRole) line(`  of which ${role}`, n);
  if (s.unclassifiedLogins) line('logins with no profile (kept)', s.unclassifiedLogins);
}

async function backup(s: Survey): Promise<string> {
  const dir = join('.local-supabase', 'reset-backups', new Date().toISOString().replace(/[:.]/g, '-'));
  mkdirSync(dir, { recursive: true });
  const tables = [
    ...WIPE.filter((t) => s.wipe.get(t.table)).map((t) => t.table),
    'dealer_orgs', 'doc_sequences',
  ];
  for (const table of tables) writeFileSync(join(dir, `${table}.json`), JSON.stringify(await readAll(table), null, 2));
  if (s.dealerProfileIds.length) {
    const { data, error } = await db.from('profiles').select('id, role, employee_code, full_name, dealer_org_id').in('id', s.dealerProfileIds);
    if (error) fail('Backing up dealer profiles', error);
    writeFileSync(join(dir, 'dealer_profiles.json'), JSON.stringify(data, null, 2));
  }
  writeFileSync(join(dir, `${MEDIA_BUCKET}-paths.json`), JSON.stringify(s.mediaFiles, null, 2));
  return dir;
}

async function wipeAll(s: Survey) {
  for (const t of WIPE) {
    if (t.cascadeOnly || !s.wipe.get(t.table)) continue;
    if (t.table === 'customers') continue;
    const { error } = await db.from(t.table).delete().not(t.key, 'is', null);
    if (error) fail(`Deleting ${t.table}`, error);
    console.log(`  emptied ${t.table}`);
  }

  for (let i = 0; i < s.mediaFiles.length; i += 100) {
    const { error } = await db.storage.from(MEDIA_BUCKET).remove(s.mediaFiles.slice(i, i + 100));
    if (error) fail(`Deleting files from ${MEDIA_BUCKET}`, error);
  }
  if (s.mediaFiles.length) console.log(`  deleted ${s.mediaFiles.length} files from ${MEDIA_BUCKET}`);

  for (let i = 0; i < s.dealerProfileIds.length; i += 100) {
    const ids = s.dealerProfileIds.slice(i, i + 100);
    for (const table of ['auth_device_sessions', 'device_block_events', 'staff_devices']) {
      const { error } = await db.from(table).delete().in('profile_id', ids);
      if (error) fail(`Deleting dealer rows from ${table}`, error);
    }
  }
  for (const id of s.dealerUserIds) {
    const { error } = await db.auth.admin.deleteUser(id);
    if (error) fail(`Deleting dealer login ${id}`, error);
  }
  if (s.dealerUserIds.length) console.log(`  deleted ${s.dealerUserIds.length} dealer logins, with their profiles and device bindings`);

  if (s.dealerOrgs) {
    const { error } = await db.from('dealer_orgs').delete().not('id', 'is', null);
    if (error) fail('Deleting dealer_orgs', error);
    console.log('  emptied dealer_orgs');
  }
  if (s.wipe.get('customers')) {
    const { error } = await db.from('customers').delete().not('id', 'is', null);
    if (error) fail('Deleting customers', error);
    console.log('  emptied customers');
  }

  const { error } = await db.from('doc_sequences').update({ last_value: 0 }).in('prefix', SEQUENCES);
  if (error) fail('Resetting doc_sequences', error);
  console.log(`  reset numbering for ${SEQUENCES.join(', ')}`);
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => a !== '--yes' && a !== '--dry-run');
  if (unknown.length || (args.includes('--yes') && args.includes('--dry-run'))) {
    throw new Error('Usage: npx tsx scripts/reset-cloud-test-data.ts [--dry-run | --yes]');
  }
  const execute = args.includes('--yes');

  console.log(`Project: ${new URL(url!).host}`);
  console.log(execute ? 'Mode: DELETE (--yes)' : 'Mode: dry run. Nothing will be changed.');

  const before = await survey();
  print(before);

  const protectedRows = before.lockedPis + before.acceptances;
  if (protectedRows) {
    console.log(`\n${before.lockedPis} locked PI(s) and ${before.acceptances} agreement acceptance(s) are protected by the database.`);
    console.log('Run this once in the Supabase SQL Editor before --yes:\n');
    console.log(readFileSync(PRE_STEP_FILE, 'utf8'));
  }

  if (!execute) {
    console.log('\nDry run finished. Nothing was changed. To delete: npx tsx scripts/reset-cloud-test-data.ts --yes');
    return;
  }
  if (protectedRows) throw new Error('Nothing was deleted. Run the SQL above first, then run --yes again.');

  const dir = await backup(before);
  console.log(`\nRows saved to ${dir} (files and passwords are not in it).`);
  await wipeAll(before);

  const after = await survey();
  const changed = Object.entries(before.kept).filter(([label, n]) => after.kept[label] !== n);
  console.log('\nPreserved, counted again');
  for (const [label, n] of Object.entries(after.kept)) line(label, n);
  if (changed.length) throw new Error(`These counts changed during the run, check them: ${changed.map(([l]) => l).join(', ')}`);
  const left = [...after.wipe].filter(([, n]) => n).map(([t, n]) => `${t} (${n})`);
  if (left.length) throw new Error(`Still has rows (someone may be using the app): ${left.join(', ')}. Run --yes again.`);
  console.log('\nDone. Test data is gone; products and staff are as they were.');
}

main().catch((e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
