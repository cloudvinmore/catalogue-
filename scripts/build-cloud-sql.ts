/**
 * npm run cloud:sql
 *
 * Builds the Supabase Cloud paste bundle in supabase/cloud_setup/ from supabase/migrations/* and supabase/seed.sql.
 * Plain file work: no database, no PGlite. Re-run after adding or changing a migration, then paste the files in order.
 *
 *   01_extensions_enums_grants.sql      extensions, the `app` schema, EVERY enum type and enum value, table grants.
 *                                        Its own run, so every enum value is COMMITTED before anything uses it
 *                                        (Postgres refuses a value added by ALTER TYPE ... ADD VALUE in the same transaction).
 *   02_schema.sql                        001_initial_schema.sql verbatim (tables, functions, triggers, buckets), then RLS on.
 *   03_policies_rpcs_buckets_seed.sql    002 ... last migration verbatim (policies, views, RPCs, storage policies, the
 *                                        hero-videos bucket), seed.sql, and one verification row.
 *
 * Every migration is idempotent, so the bundle may be run again on the same project.
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations');
const SEED = path.join(ROOT, 'supabase', 'seed.sql');
const OUT = path.join(ROOT, 'supabase', 'cloud_setup');

const BUCKETS = ['claim-photos', 'claim-videos', 'gate-photos', 'hero-videos', 'product-images', 'staff-avatars', 'visiting-cards', 'complaint-media', 'product-files'];

const read = (file: string) => fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const migrationFiles = fs
  .readdirSync(MIGRATIONS)
  .filter((f) => /^\d{3}_.+\.sql$/.test(f))
  .sort();
if (migrationFiles[0] !== '001_initial_schema.sql') throw new Error('supabase/migrations must start with 001_initial_schema.sql');
const last = migrationFiles[migrationFiles.length - 1];

// ---- 1. Every enum statement, from every migration --------------------------------------------------------------
const createTypes: string[] = [];
const addValues: string[] = [];
for (const f of migrationFiles) {
  for (const raw of read(path.join(MIGRATIONS, f)).split('\n')) {
    const line = raw.trim();
    if (/^--/.test(line)) continue;
    if (/create type\s/i.test(line)) {
      // Only the one-line, idempotent form is understood: do $$ begin create type ... exception when duplicate_object ... end $$;
      if (!/^do \$\$ begin create type public\.\w+ as enum \(.*\); exception when duplicate_object then null; end \$\$;$/i.test(line)) {
        throw new Error(`${f}: enum not in the one-line idempotent form, extend build-cloud-sql.ts:\n  ${line}`);
      }
      if (!createTypes.includes(line)) createTypes.push(line);
    } else if (/alter type .* add value/i.test(line)) {
      if (!/^alter type public\.\w+ add value if not exists '[^']+'( (before|after) '[^']+')?;$/i.test(line)) {
        throw new Error(`${f}: ALTER TYPE ... ADD VALUE without IF NOT EXISTS (or split over lines):\n  ${line}`);
      }
      if (!addValues.includes(line)) addValues.push(line);
    } else if (/alter type .* rename value|drop type/i.test(line)) {
      throw new Error(`${f}: enum rename/drop is not handled by the cloud bundle:\n  ${line}`);
    }
  }
}

// ---- 2. Tables created by 001 (RLS switched on at the end of 02, as 002 does) -----------------------------------
const schemaSql = read(path.join(MIGRATIONS, '001_initial_schema.sql'));
const tables = [...schemaSql.matchAll(/create table if not exists public\.(\w+)/gi)].map((m) => m[1]);
const uniqueTables = [...new Set(tables)];
for (const f of migrationFiles.slice(1)) {
  for (const m of read(path.join(MIGRATIONS, f)).matchAll(/create table if not exists public\.(\w+)/gi)) {
    if (!uniqueTables.includes(m[1])) throw new Error(`${f} creates public.${m[1]}, which 001 does not declare. Add it to 001 (fresh installs) first.`);
  }
}

// ---- 2b. 001 / 002 carry verbatim `-- >>> NNN:name` mirrors of the later migrations: fail on any drift ------------
const blocksOf = (src: string) =>
  new Map([...src.matchAll(/^-- >>> (\d{3}:\w+)\n([\s\S]*?)^-- <<< \1$/gm)].map((m) => [m[1], m[2]] as const));
const mirrored = new Map<string, string>();
for (const base of ['001_initial_schema.sql', '002_rls_policies.sql']) {
  for (const [tag, body] of blocksOf(read(path.join(MIGRATIONS, base)))) mirrored.set(tag, body);
}
const seen = new Set<string>();
// Mirroring started with 008 (007 marks its own sections but was never copied).
for (const f of migrationFiles.filter((name) => name >= '008')) {
  for (const [tag, body] of blocksOf(read(path.join(MIGRATIONS, f)))) {
    if (tag.endsWith(':preview')) continue; // a commented query to run by hand, not part of the schema
    seen.add(tag);
    if (!tag.startsWith(f.slice(0, 3))) throw new Error(`${f}: block ${tag} carries another migration's number.`);
    if (!mirrored.has(tag)) throw new Error(`${f}: block ${tag} is not mirrored in 001 or 002.`);
    if (mirrored.get(tag) !== body) throw new Error(`${f}: block ${tag} differs from its mirror in 001 / 002. Copy it again, verbatim.`);
  }
}
for (const tag of mirrored.keys()) if (!seen.has(tag)) throw new Error(`001 / 002 mirror ${tag}, but no migration has that block.`);

// ---- 3. Buckets: each must be declared somewhere --------------------------------------------------------------
const allSql = migrationFiles.map((f) => read(path.join(MIGRATIONS, f))).join('\n');
for (const b of BUCKETS) {
  if (!new RegExp(`\\('${b}',\\s*'${b}',\\s*false,`).test(allSql)) throw new Error(`Bucket ${b} is not created as a private bucket in the migrations.`);
}

// ---- Write ---------------------------------------------------------------------------------------------------------
const banner = (title: string, lines: string[]) =>
  [
    '-- =====================================================================',
    `-- INDFURN Smart Catalogue: Supabase Cloud setup, ${title}`,
    '-- GENERATED by `npm run cloud:sql` from supabase/migrations + seed.sql. Do not edit by hand.',
    ...lines.map((l) => `-- ${l}`),
    '-- =====================================================================',
    '',
  ].join('\n');

const part1 = [
  banner('step 1 of 3 (extensions, enums, grants)', [
    'Paste into Supabase Dashboard > SQL Editor > New query, Run. Then run 02_schema.sql as a SEPARATE query.',
    'Why a separate run: Postgres will not let a statement use an enum value that ALTER TYPE ... ADD VALUE added in the',
    'same transaction, and the SQL editor runs one paste as one transaction. Committing the enums first removes that risk.',
  ]),
  'create extension if not exists pgcrypto with schema extensions;',
  'create extension if not exists pg_trgm with schema extensions;',
  'create schema if not exists app;          -- private helpers (NOT exposed via the Data API)',
  '',
  '-- Every enum type, then every value added later (all idempotent).',
  ...createTypes,
  ...addValues,
  '',
  '-- Table grants the app was built and tested with (classic Supabase defaults, minus anon).',
  '-- New projects created with "automatically expose new tables" switched off have none of these, and every query would',
  '-- fail with "permission denied". RLS still decides which ROWS anyone sees; 03 revokes anon everywhere and narrows',
  '-- user_passkeys, webauthn_challenges and auth_attempts again.',
  'grant usage on schema public to anon, authenticated, service_role;',
  'alter default privileges in schema public grant all on tables to authenticated, service_role;',
  'alter default privileges in schema public grant all on sequences to authenticated, service_role;',
  'alter default privileges in schema public grant execute on functions to authenticated, service_role;',
  '',
  "select 'step 1 done: run 02_schema.sql next' as status;",
  '',
].join('\n');

const part2 = [
  banner('step 2 of 3 (schema: 001_initial_schema.sql)', [
    'Run AFTER 01_extensions_enums_grants.sql, as its own query. Then run 03_policies_rpcs_buckets_seed.sql.',
  ]),
  '-- ######################## 001_initial_schema.sql ########################',
  schemaSql.trimEnd(),
  '',
  '-- RLS on for every table straight away (002 in step 3 does the same and adds the policies).',
  ...uniqueTables.map((t) => `alter table public.${t} enable row level security;`),
  '',
  "select 'step 2 done: run 03_policies_rpcs_buckets_seed.sql next' as status;",
  '',
].join('\n');

const verify = `
-- ---------------------------------------------------------------------
-- Verification: one row. Every column should read as its name says.
-- ---------------------------------------------------------------------
select
  (select count(*) from storage.buckets where id in (${BUCKETS.map((b) => `'${b}'`).join(', ')}) and not public) as private_buckets_expect_9,
  (select count(*) from storage.buckets where public)                                                as public_buckets_expect_0,
  (select file_size_limit from storage.buckets where id = 'claim-videos')                            as claim_videos_expect_15728640,
  (select file_size_limit from storage.buckets where id = 'hero-videos')                             as hero_videos_expect_26214400,
  (select count(distinct proname) from pg_proc where proname in ('search_claimable_orders','handover_customer_visit','claim_link_labels','auth_fail','get_public_staff_card','list_staff_for_media')) as key_functions_expect_6,
  (select count(*) from pg_trigger where tgname in ('orders_guard_tier','order_items_guard_tier','profiles_guard_write')) as guard_triggers_expect_3,
  (select count(*) from pg_tables where schemaname = 'public' and not rowsecurity)                   as tables_without_rls_expect_0,
  has_column_privilege('authenticated', 'public.profiles', 'full_name', 'select')                   as authenticated_reads_profile_names_expect_true,
  has_column_privilege('authenticated', 'public.profiles', 'phone', 'select')                       as authenticated_reads_profile_phones_expect_false,
  (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'app' and p.proname = 'session_ok' and p.prosrc not like '%device_lock_mode%') as session_ok_registered_only_expect_1,
  has_table_privilege('authenticated', 'public.auth_attempts', 'select')                            as authenticated_reads_auth_attempts_expect_false,
  has_table_privilege('anon', 'public.products', 'select')                                          as anon_reads_products_expect_false,
  (select count(*) from public.app_settings where key in ('company_profile','pi_terms'))            as seed_settings_expect_2,
  (select count(*) from pg_tables where schemaname = 'public' and rowsecurity and tablename in ('staff_devices','staff_device_settings','auth_device_sessions','device_block_events','device_pairing_codes')) as device_tables_expect_5,
  (select count(*) from public.app_settings where key = 'device_lock')                               as device_lock_setting_expect_1,
  (select count(*) from pg_views where schemaname = 'public' and viewname = 'products_dealer')       as products_dealer_expect_0,
  (select count(*) from pg_policies where tablename = 'dealer_orgs' and policyname in ('dealer_orgs_owner_update','dealer_orgs_member_select')) as dealer_org_policies_expect_0,
  (select count(*) from pg_views where schemaname = 'public' and viewname in ('dealer_products','dealer_variants')) as dealer_views_expect_2,
  has_table_privilege('authenticated', 'public.dealer_pricing', 'select')                            as authenticated_reads_dealer_pricing_expect_false;
`;

const part3 = [
  banner(`step 3 of 3 (002 ... ${last.slice(0, 3)} + seed.sql)`, [
    'Run AFTER 02_schema.sql, as its own query. The editor may warn about destructive operations (drop policy / drop',
    'function if exists, used to re-create them): choose "Run this query". The last statement prints one check row.',
  ]),
  ...migrationFiles.slice(1).flatMap((f) => [`-- ######################## ${f} ########################`, read(path.join(MIGRATIONS, f)).trimEnd(), '']),
  '-- ######################## seed.sql ########################',
  read(SEED).trimEnd(),
  verify,
].join('\n');

fs.mkdirSync(OUT, { recursive: true });
const files: [string, string][] = [
  ['01_extensions_enums_grants.sql', part1],
  ['02_schema.sql', part2],
  ['03_policies_rpcs_buckets_seed.sql', part3],
];
for (const [name, body] of files) fs.writeFileSync(path.join(OUT, name), body);

console.log(`supabase/cloud_setup/ written from ${migrationFiles.length} migrations (001 ... ${last}) + seed.sql:`);
for (const [name, body] of files) console.log(`  ${name.padEnd(36)} ${(Buffer.byteLength(body) / 1024).toFixed(0).padStart(4)} KB`);
console.log(`  mirrors: ${seen.size} blocks match 001 / 002`);
console.log(`  enums:${createTypes.length} types, ${addValues.length} added values; RLS on ${uniqueTables.length} tables; buckets: ${BUCKETS.join(', ')}`);
