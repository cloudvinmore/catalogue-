/**
 * Reversible US-style TEST data on the Supabase Cloud project, plus removal of the old "QA-*" test rows.
 *
 *   npx tsx scripts/seed-us-test-data.ts                 dry run (default): reads Cloud, writes nothing
 *   npx tsx scripts/seed-us-test-data.ts --yes           deletes the listed QA-* rows, then inserts the test set
 *   npx tsx scripts/seed-us-test-data.ts --remove        dry run of the removal
 *   npx tsx scripts/seed-us-test-data.ts --remove --yes  deletes only the test set, and whatever was added on top of it
 *
 * SAFETY:
 *   - Products, variants, prices, photos, staff profiles and app_settings are only ever read. A fingerprint of them is
 *     taken before and after every write run.
 *   - Test rows carry the id prefix 5eed2026-0000-4000-8000- and nothing else is matched by --remove, except rows that
 *     hang off them (a quotation or complaint made while testing).
 *   - QA cleanup deletes only the ids listed in QA_CUSTOMERS / QA_DEALERS below, and only while their name still starts
 *     with "QA". Everything else is reported as real and left alone.
 *   - dealer_terms_acceptances (append-only, 041) is never written.
 *   - Every row about to be deleted is first copied to .local-supabase/reset-backups/ (git-ignored).
 *   - Reads .env.local, refuses anything that is not a *.supabase.co project, never prints a key or a password.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { config } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { writeFollowupNote, type FollowupMethod } from '../src/lib/followups-shared';
import { defaultGstType, lineFigures, orderTotals, round2 } from '../src/lib/money';

config({ path: '.env.local', quiet: true });

/* ---------------------------------------------------------------- identity ------------------------------------------ */

const PREFIX = '5eed2026-0000-4000-8000-';
/** kind: 1 customer, 2 visit, 3 follow-up, 4 order, 5 order line, 6 dealer firm, 7 dealer login, 8 complaint. */
const sid = (kind: number, n: number) => `${PREFIX}${kind}${String(n).padStart(11, '0')}`;
const isSeed = (id: string | null | undefined) => !!id && id.startsWith(PREFIX);

const QA_CUSTOMERS = [
  'd868c739-65d4-4d1e-ad2a-bfdc6e67a4bd',
  '0b7a636a-3dff-49de-8242-bf4f53a4547a',
  '3411f1dc-fca1-40a0-84a1-4ec6ad9c8312',
  '683ec105-a571-4a46-96f3-f22c1fe04b75',
  '91d87ea4-2c97-4671-827a-0cc3498d8cc4',
  '38035aad-e3ca-40e2-9b18-d0b43cf657f1',
  '4a542efe-a3f5-47b4-8159-32b4aac4958f',
  '0c870a48-b420-482d-b8fe-78698dccc23e',
];
const QA_DEALERS = [
  '48e7b020-fa1e-44ef-963f-d21af877f9e3', // DL1001
  '237fd27b-187d-44e6-961f-8ec26619cabf', // DL1003
  'cc8b32a4-d56c-4189-adb3-43cc7e91e1d0', // DL1004
  '2d42e109-3af0-4eb4-b578-b8316768a6ac', // DL1005
  '0ba0f79e-688a-4c32-80e3-4caf6d92c365', // DL1006
  '1daab3cc-3691-4322-84dc-094919df6179', // DL1007
];
const DEALER_ROLES = ['dealer_owner', 'dealer_staff'];

/* ---------------------------------------------------------------- plumbing ------------------------------------------ */

type Row = Record<string, unknown> & { id?: string };
type Db = SupabaseClient;

function connect(): Db {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local.');
  if (!new URL(url).hostname.endsWith('.supabase.co')) throw new Error('This script only runs against a *.supabase.co project.');
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

/** Every matching row, 1000 at a time. `match` = [column, values]; an empty value list reads nothing. */
async function readRows(db: Db, table: string, columns = '*', match?: [string, string[]]): Promise<Row[]> {
  if (match && !match[1].length) return [];
  const chunks = match ? Array.from({ length: Math.ceil(match[1].length / 100) }, (_, i) => match[1].slice(i * 100, i * 100 + 100)) : [null];
  const out: Row[] = [];
  for (const chunk of chunks) {
    for (let from = 0; ; from += 1000) {
      let q = db.from(table).select(columns).range(from, from + 999);
      if (match && chunk) q = q.in(match[0], chunk);
      const { data, error } = await q;
      if (error) throw new Error(`Reading ${table}: ${error.message}`);
      out.push(...((data ?? []) as unknown as Row[]));
      if ((data?.length ?? 0) < 1000) break;
    }
  }
  return out;
}

async function insert(db: Db, table: string, rows: Row[]) {
  if (!rows.length) return;
  const { error } = await db.from(table).insert(rows);
  if (error) throw new Error(`Inserting into ${table}: ${error.message}`);
}

async function update(db: Db, table: string, id: string, patch: Row) {
  const { error } = await db.from(table).update(patch).eq('id', id);
  if (error) throw new Error(`Updating ${table}: ${error.message}`);
}

async function remove(db: Db, table: string, column: string, values: string[]) {
  for (let i = 0; i < values.length; i += 100) {
    const { error } = await db.from(table).delete().in(column, values.slice(i, i + 100));
    if (error) throw new Error(`Deleting from ${table}: ${error.message}`);
  }
}

const ids = (rows: Row[]) => rows.map((r) => r.id as string);
const unique = (values: string[]) => [...new Set(values)];

/** What must not change: counts plus the latest edit of the protected tables. */
async function fingerprint(db: Db): Promise<string> {
  const latest = async (table: string, column: string) => {
    const { data, count, error } = await db.from(table).select(column, { count: 'exact' }).order(column, { ascending: false }).limit(1);
    if (error) throw new Error(`Reading ${table}: ${error.message}`);
    return `${table} ${count} (last edit ${String((data?.[0] as unknown as Row | undefined)?.[column] ?? '-')})`;
  };
  const staff = (await readRows(db, 'profiles', 'id, role, is_active, updated_at')).filter((p) => !DEALER_ROLES.includes(String(p.role)));
  const staffLast = staff.map((p) => String(p.updated_at)).sort().at(-1) ?? '-';
  const variants = await db.from('product_variants').select('id', { count: 'exact', head: true });
  if (variants.error) throw new Error(`Reading product_variants: ${variants.error.message}`);
  return [
    await latest('products', 'updated_at'),
    `product_variants ${variants.count}`,
    `staff profiles ${staff.length} (last edit ${staffLast})`,
    await latest('app_settings', 'updated_at'),
  ].join('\n  ');
}

/* ---------------------------------------------------------------- removal ------------------------------------------- */

type Scope = { tables: [string, Row[]][]; customerIds: string[]; orgIds: string[]; kept: string[] };

/** Everything that goes when these customers and dealer firms go. Reads only. */
async function collectScope(db: Db, wantCustomers: string[], wantOrgs: string[]): Promise<Scope> {
  const kept: string[] = [];
  let customers = await readRows(db, 'customers', '*', ['id', wantCustomers]);
  const orgs = await readRows(db, 'dealer_orgs', '*', ['id', wantOrgs]);
  const orgIds = ids(orgs);

  // Never clear a link on a record that is staying, and never leave a locked PI half removed.
  const linkedOrgs = (await readRows(db, 'dealer_orgs', 'id, dealer_code, customer_id', ['customer_id', ids(customers)])).filter((o) => !orgIds.includes(o.id as string));
  const locked = (await readRows(db, 'orders_quotes', 'customer_id, doc_number, status', ['customer_id', ids(customers)])).filter((o) =>
    ['PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID'].includes(String(o.status)),
  );
  for (const o of linkedOrgs) kept.push(`customer ${String(o.customer_id)} is linked to dealer ${String(o.dealer_code)}, which is staying`);
  for (const o of locked) kept.push(`customer ${String(o.customer_id)} holds locked ${String(o.doc_number)}`);
  const blocked = new Set([...linkedOrgs, ...locked].map((r) => r.customer_id as string));
  customers = customers.filter((c) => !blocked.has(c.id as string));
  const customerIds = ids(customers);

  const orders = await readRows(db, 'orders_quotes', '*', ['customer_id', customerIds]);
  const items = await readRows(db, 'order_items', '*', ['order_id', ids(orders)]);
  const followups = await readRows(db, 'customer_followups', '*', ['customer_id', customerIds]);
  const visits = await readRows(db, 'customer_visits', '*', ['customer_id', customerIds]);
  const complaints = await readRows(db, 'dealer_complaints', '*', ['dealer_org_id', orgIds]);
  const inspections = await readRows(db, 'complaint_inspections', '*', ['complaint_id', ids(complaints)]);
  const decisions = await readRows(db, 'complaint_decisions', '*', ['complaint_id', ids(complaints)]);
  const tasks = await readRows(db, 'complaint_tasks', '*', ['complaint_id', ids(complaints)]);
  const returns = await readRows(db, 'complaint_returns', '*', ['complaint_id', ids(complaints)]);
  const logins = await readRows(db, 'profiles', 'id, employee_code, full_name, role, dealer_org_id', ['dealer_org_id', orgIds]);
  if (logins.some((p) => !DEALER_ROLES.includes(String(p.role)))) throw new Error('A staff account is attached to one of these dealer firms. Nothing was changed.');
  const wishlists = await readRows(db, 'dealer_wishlists', '*', ['dealer_org_id', orgIds]);
  const enquiries = await readRows(db, 'dealer_enquiries', '*', ['dealer_org_id', orgIds]);
  const lookbooks = await readRows(db, 'lookbook_shares', '*', ['dealer_org_id', orgIds]);
  const invites = [
    ...(await readRows(db, 'dealer_invites', '*', ['dealer_org_id', orgIds])),
    ...(await readRows(db, 'dealer_invites', '*', ['customer_id', customerIds])).filter((i) => !i.dealer_org_id),
  ];
  const alerts = await readRows(db, 'user_notifications', '*', ['entity_id', unique([...ids(complaints), ...orgIds, ...ids(orders), ...customerIds])]);

  return {
    customerIds,
    orgIds,
    kept,
    tables: [
      ['customers', customers],
      ['customer_visits', visits],
      ['customer_followups', followups],
      ['orders_quotes', orders],
      ['order_items', items],
      ['dealer_orgs', orgs],
      ['profiles (dealer logins)', logins],
      ['dealer_complaints', complaints],
      ['complaint_inspections', inspections],
      ['complaint_decisions', decisions],
      ['complaint_tasks', tasks],
      ['complaint_returns', returns],
      ['dealer_wishlists', wishlists],
      ['dealer_enquiries', enquiries],
      ['lookbook_shares', lookbooks],
      ['dealer_invites', invites],
      ['user_notifications', alerts],
    ],
  };
}

const table = (s: Scope, name: string) => s.tables.find(([t]) => t === name)?.[1] ?? [];
const scopeSize = (s: Scope) => s.tables.reduce((n, [, rows]) => n + rows.length, 0);

function printScope(s: Scope) {
  for (const [name, rows] of s.tables) if (rows.length) console.log(`  ${name.padEnd(26)}${rows.length}`);
  for (const k of s.kept) console.log(`  KEPT: ${k}`);
}

async function deleteScope(db: Db, s: Scope, label: string) {
  if (!scopeSize(s)) return;
  const dir = path.join('.local-supabase', 'reset-backups', `${new Date().toISOString().replace(/[:.]/g, '-')}-${label}`);
  mkdirSync(dir, { recursive: true });
  for (const [name, rows] of s.tables) if (rows.length) writeFileSync(path.join(dir, `${name.split(' ')[0]}.json`), JSON.stringify(rows, null, 2));
  console.log(`  Backup: ${dir}`);

  await remove(db, 'user_notifications', 'id', ids(table(s, 'user_notifications')));
  await remove(db, 'lookbook_shares', 'dealer_org_id', s.orgIds);
  await remove(db, 'dealer_invites', 'dealer_org_id', s.orgIds);
  await remove(db, 'dealer_invites', 'code_hash', table(s, 'dealer_invites').map((i) => String(i.code_hash)));
  await remove(db, 'orders_quotes', 'id', ids(table(s, 'orders_quotes'))); // lines cascade
  await remove(db, 'customer_followups', 'customer_id', s.customerIds);
  await remove(db, 'customer_visits', 'customer_id', s.customerIds);
  await remove(db, 'dealer_complaints', 'dealer_org_id', s.orgIds); // assessment, decision, tasks, return cascade
  for (const login of table(s, 'profiles (dealer logins)')) {
    const { error } = await db.auth.admin.deleteUser(login.id as string); // the profile cascades
    if (error) throw new Error(`Deleting dealer login ${String(login.employee_code)}: ${error.message}`);
  }
  await remove(db, 'dealer_orgs', 'id', s.orgIds);
  await remove(db, 'customers', 'id', s.customerIds);
}

/* ---------------------------------------------------------------- the test set -------------------------------------- */

const IST_MS = 330 * 60_000;
const DAY_MS = 86_400_000;
const istDate = (offset: number) => new Date(Date.now() + IST_MS + offset * DAY_MS).toISOString().slice(0, 10);
const ago = (days: number, hours = 0) => new Date(Date.now() - days * DAY_MS - hours * 3_600_000).toISOString();
const ahead = (days: number) => new Date(Date.now() + days * DAY_MS).toISOString();
/** Days since Monday in IST, so a "this week" quotation never lands in last week. */
const sinceMonday = () => (new Date(Date.now() + IST_MS).getUTCDay() + 6) % 7;

const STAFF_CODES = { admin: 'EMP-800', manager: 'EMP-801', sales: 'EMP-802', dispatch: 'EMP-804', receiving: 'EMP-805', warehouse: 'EMP-806', driver: 'EMP-807', service: 'EMP-808', accounts: 'EMP-809' } as const;
type Staff = Record<keyof typeof STAFF_CODES, { id: string; full_name: string }>;

async function resolveStaff(db: Db): Promise<Staff> {
  const rows = await readRows(db, 'profiles', 'id, employee_code, full_name, is_active', ['employee_code', Object.values(STAFF_CODES)]);
  const entries = Object.entries(STAFF_CODES).map(([key, code]) => {
    const p = rows.find((r) => r.employee_code === code);
    if (!p || !p.is_active || !String(p.full_name).startsWith('Review ')) {
      throw new Error(`${code} is missing or not a "Review" account. Create them first: npx tsx scripts/manage-review-staff.ts --yes`);
    }
    return [key, { id: p.id as string, full_name: String(p.full_name) }];
  });
  return Object.fromEntries(entries) as Staff;
}

type Brand = 'WESTLA' | 'WONDERWOOD' | 'GENERAL';
type Pick = { productId: string; variantId: string; sku: string; name: string; brand: Brand; color: string; image: string; dp: number; mrp: number; gst: number };

/** In-stock published products with a photo, one colour each, brands taken in turn. */
async function pickProducts(db: Db, count: number): Promise<Pick[]> {
  const products = (await readRows(db, 'products', 'id, sku_code, name, brand, dp_price, mrp_price, gst_rate, specs, is_active, publish_status'))
    .filter((p) => p.is_active && p.publish_status === 'PUBLISHED' && Number(p.dp_price) > 0 && Number(p.mrp_price) > 0)
    .filter((p) => (p.specs as Row | null)?.availability !== 'Out of stock')
    .sort((a, b) => String(a.sku_code).localeCompare(String(b.sku_code)));
  const variants = await readRows(db, 'product_variants', 'id, product_id, variant_sku, color_name, price_delta, images, is_hero, is_active', ['product_id', ids(products)]);

  const byBrand: Record<Brand, Pick[]> = { WESTLA: [], WONDERWOOD: [], GENERAL: [] };
  for (const p of products) {
    const out = new Set(((p.specs as Row | null)?.out_of_stock_variants as string[] | undefined) ?? []);
    const v = variants
      .filter((x) => x.product_id === p.id && x.is_active && !out.has(x.id as string) && (x.images as string[] | null)?.length)
      .sort((a, b) => Number(b.is_hero) - Number(a.is_hero) || String(a.variant_sku).localeCompare(String(b.variant_sku)))[0];
    if (!v) continue;
    const delta = Number(v.price_delta ?? 0);
    byBrand[p.brand as Brand].push({
      productId: p.id as string,
      variantId: v.id as string,
      sku: String(v.variant_sku),
      name: String(p.name),
      brand: p.brand as Brand,
      color: String(v.color_name),
      image: (v.images as string[])[0],
      dp: round2(Number(p.dp_price) + delta),
      mrp: round2(Number(p.mrp_price) + delta),
      gst: Number(p.gst_rate ?? 18),
    });
  }
  const picks: Pick[] = [];
  for (let i = 0; picks.length < count && i < products.length; i++) {
    for (const brand of ['WESTLA', 'WONDERWOOD', 'GENERAL'] as const) if (byBrand[brand][i] && picks.length < count) picks.push(byBrand[brand][i]);
  }
  if (picks.length < count) throw new Error(`Only ${picks.length} in-stock products with a photo were found; ${count} are needed.`);
  return picks;
}

type Cust = {
  firm: string | null; name: string; segment: 'B2B_REGISTERED' | 'B2B_UNREGISTERED' | 'RETAIL' | 'ARCHITECT_DESIGNER';
  gstin?: string; address: string; who: 'sales' | 'manager'; channel: 'SHOWROOM' | 'PHONE' | 'EXPO' | 'FIELD';
  daysAgo: number; visits: number; incomplete?: boolean; outcome: string;
};

// Town goes last so the app's town filter reads it. GSTINs use state code 99 and the letters TEST: no such firm exists.
const CUSTOMERS: Cust[] = [
  { firm: 'Austin Modern Living', name: 'Ethan Walker', segment: 'B2B_REGISTERED', gstin: '99TESTA0001A1Z0', address: '1200 Congress Ave (TX 78701), Austin', who: 'sales', channel: 'SHOWROOM', daysAgo: 0, visits: 3, outcome: 'Wants a display set for the new floor' },
  { firm: 'Seattle Timber Co.', name: 'Grace Coleman', segment: 'B2B_REGISTERED', gstin: '99TESTB0002A1Z0', address: '418 Pine St (WA 98101), Seattle', who: 'sales', channel: 'PHONE', daysAgo: 1, visits: 2, outcome: 'Asked for a written quotation' },
  { firm: 'Denver Studio Interiors', name: 'Mason Reed', segment: 'B2B_REGISTERED', address: '2300 Larimer St (CO 80205), Denver', who: 'sales', channel: 'SHOWROOM', daysAgo: 3, visits: 1, outcome: 'Will send the tax certificate' },
  { firm: 'Portland Craft House', name: 'Hannah Brooks', segment: 'B2B_UNREGISTERED', address: '77 NW Couch St (OR 97209), Portland', who: 'sales', channel: 'FIELD', daysAgo: 2, visits: 2, outcome: 'Comparing two chair ranges' },
  { firm: 'Chicago Loft Furnishings', name: 'Tyler Hayes', segment: 'B2B_UNREGISTERED', address: '540 W Fulton Market (IL 60661), Chicago', who: 'manager', channel: 'EXPO', daysAgo: 0, visits: 1, outcome: 'Met at the expo stand' },
  { firm: null, name: 'Olivia Parker', segment: 'RETAIL', address: '14 Marlborough St (MA 02116), Boston', who: 'sales', channel: 'SHOWROOM', daysAgo: 4, visits: 1, outcome: 'Furnishing a living room' },
  { firm: null, name: 'Jacob Miller', segment: 'RETAIL', address: '905 Gaylord St (CO 80206), Denver', who: 'manager', channel: 'EXPO', daysAgo: 0, visits: 1, outcome: 'Liked the dining chairs' },
  { firm: 'Boston Hearth Furniture', name: 'Claire Donovan', segment: 'B2B_REGISTERED', gstin: '99TESTC0003A1Z0', address: '33 Newbury St (MA 02116), Boston', who: 'manager', channel: 'EXPO', daysAgo: 1, visits: 1, outcome: 'Interested in a dealership' },
  { firm: 'Harbor and Pine Design Studio', name: 'Ava Sullivan', segment: 'ARCHITECT_DESIGNER', address: '610 Kettner Blvd (CA 92101), San Diego', who: 'sales', channel: 'PHONE', daysAgo: 2, visits: 2, outcome: 'Needs a lookbook for a client' },
  { firm: 'San Diego Coastal Home', name: 'Noah Bennett', segment: 'B2B_UNREGISTERED', address: '', who: 'sales', channel: 'EXPO', daysAgo: 0, visits: 1, incomplete: true, outcome: 'Quick entry at the expo' },
];

/** [customer index, day offset, method, time, reason, done] */
const FOLLOWUPS: [number, number, FollowupMethod, string, string, boolean][] = [
  [3, -5, 'Call', '11:00', 'Confirm which chair range they chose', false],
  [2, -2, 'WhatsApp', '15:30', 'Collect the tax certificate', false],
  [8, -1, 'Call', '10:30', 'Check the client approved the lookbook', false],
  [0, 0, 'Visit', '11:30', 'Walk through the display set draft', false],
  [1, 0, 'Call', '14:00', 'Confirm the quotation arrived', false],
  [4, 0, 'WhatsApp', '17:00', 'Send catalogue photos after the expo', false],
  [5, 1, 'Call', '10:30', 'Ask for room measurements', false],
  [7, 1, 'Call', '16:00', 'Discuss dealership terms', false],
  [6, 4, 'WhatsApp', '12:00', 'Share the dining chair colours', false],
  [1, -3, 'Call', '12:00', 'Shared price list and delivery address', true],
  [0, -6, 'Visit', '10:00', 'Showroom walk-through completed', true],
];

/** tier follows the segment. quotedDaysAgo null = stays a draft; 13 makes one "Expiring soon". */
const ORDERS: { customer: number; quotedDaysAgo: number | null; lines: [pick: number, qty: number][] }[] = [
  { customer: 0, quotedDaysAgo: null, lines: [[0, 8], [1, 6], [2, 4]] },
  { customer: 5, quotedDaysAgo: null, lines: [[3, 1], [4, 2]] },
  { customer: 8, quotedDaysAgo: null, lines: [[5, 2], [6, 1]] },
  { customer: 1, quotedDaysAgo: 0, lines: [[1, 12], [7, 6]] },
  { customer: 6, quotedDaysAgo: 1, lines: [[2, 4], [8, 1]] },
  { customer: 3, quotedDaysAgo: 13, lines: [[9, 10], [0, 4]] },
];

/** Dealer firms with one login each. `customer` links the firm to that test customer. */
const DEALERS: { code: string; firm: string; contact: string; mobile: string; city: string; address: string; customer: number | null }[] = [
  { code: 'DL9001', firm: 'Nashville Oak and Co.', contact: 'Luke Harrison', mobile: '9000080011', city: 'Nashville, TN', address: '1108 Broadway (TN 37203)', customer: null },
  { code: 'DL9002', firm: 'Austin Modern Living', contact: 'Ethan Walker', mobile: '9000080001', city: 'Austin, TX', address: '1200 Congress Ave (TX 78701)', customer: 0 },
  { code: 'DL9003', firm: 'Seattle Timber Co.', contact: 'Grace Coleman', mobile: '9000080002', city: 'Seattle, WA', address: '418 Pine St (WA 98101)', customer: 1 },
];

const COMPLAINTS = [
  { dealer: 0, stage: 'New, waiting for the salesperson', daysAgo: 0, text: 'Left armrest joint was loose when the carton was opened.' },
  { dealer: 1, stage: 'Assessed, waiting for approval', daysAgo: 2, text: 'Deep scratch across the seat shell on one chair.' },
  { dealer: 2, stage: 'Replacement approved (Dispatch, Driver)', daysAgo: 3, text: 'One leg is shorter than the others and the chair rocks.' },
  { dealer: 0, stage: 'Repair approved (Service)', daysAgo: 4, text: 'Gas lift slowly sinks while seated.' },
  { dealer: 1, stage: 'Return picked up (Receiving and Warehouse)', daysAgo: 5, text: 'Wrong upholstery colour was delivered.' },
  { dealer: 2, stage: 'Return received, credit note due (Accounts)', daysAgo: 7, text: 'Frame weld cracked within the first week.' },
];

const WISHLIST: [dealer: number, pick: number][] = [[0, 0], [1, 0], [1, 3], [2, 5]];

const PLANNED: [string, number][] = [
  ['customers', CUSTOMERS.length],
  ['customer_visits', CUSTOMERS.length],
  ['customer_followups', FOLLOWUPS.length],
  ['orders_quotes', ORDERS.length],
  ['order_items', ORDERS.reduce((n, o) => n + o.lines.length, 0)],
  ['dealer_orgs', DEALERS.length],
  ['profiles (dealer logins)', DEALERS.length],
  ['dealer_complaints', COMPLAINTS.length],
  ['complaint_inspections', 5],
  ['complaint_decisions', 4],
  ['complaint_tasks', 13],
  ['complaint_returns', 2],
  ['dealer_wishlists', WISHLIST.length],
];

function printPlan(picks: Pick[], staff: Staff) {
  for (const [name, n] of PLANNED) console.log(`  ${name.padEnd(26)}${n}`);
  console.log('\nCustomers:');
  CUSTOMERS.forEach((c, i) =>
    console.log(`  90000800${String(i + 1).padStart(2, '0')}  ${(c.firm ?? c.name).padEnd(30)} ${c.segment.padEnd(19)} ${c.channel.padEnd(9)} ${c.who === 'sales' ? staff.sales.full_name : staff.manager.full_name}${c.gstin ? '' : c.segment === 'B2B_REGISTERED' ? '  (no GSTIN)' : ''}${c.incomplete ? '  (quick entry)' : ''}`),
  );
  console.log('\nFollow-ups: 3 overdue, 3 today, 2 tomorrow, 1 later, 2 completed');
  console.log('\nQuotations and drafts:');
  for (const o of ORDERS) {
    const c = CUSTOMERS[o.customer];
    const lines = o.lines.map(([p, q]) => `${q} x ${picks[p].sku}`).join(', ');
    console.log(`  ${o.quotedDaysAgo === null ? 'Draft    ' : 'Quotation'}  ${(c.firm ?? c.name).padEnd(30)} ${lines}`);
  }
  console.log('\nDealer firms (each with one login and a random password that is not kept):');
  for (const d of DEALERS) console.log(`  ${d.code}  ${d.firm}, ${d.city}`);
  console.log('\nComplaints:');
  COMPLAINTS.forEach((c, i) => console.log(`  CMP-2026-900${i + 1}  ${DEALERS[c.dealer].code}  ${c.stage}`));
}

async function seed(db: Db, staff: Staff, picks: Pick[]) {
  const customerIds = CUSTOMERS.map((_, i) => sid(1, i + 1));
  const visitIds = CUSTOMERS.map((_, i) => sid(2, i + 1));
  const owner = (c: Cust) => (c.who === 'sales' ? staff.sales.id : staff.manager.id);

  await insert(
    db,
    'customers',
    CUSTOMERS.map((c, i) => {
      const mobile = `90000800${String(i + 1).padStart(2, '0')}`;
      return {
        id: customerIds[i], full_name: c.name, mobile_number: mobile, whatsapp_number: mobile, business_name: c.firm,
        segment: c.segment, gstin: c.gstin ?? null, gst_health_status: 'NOT_CHECKED',
        billing_address: c.address || null, shipping_address: c.address || null,
        assigned_salesman_id: owner(c), default_brand_view: 'BOTH', visit_count: c.visits,
        last_visited_at: ago(c.daysAgo, 1), profile_complete: !c.incomplete, notes: 'Test data',
        created_by: owner(c), created_at: ago(c.daysAgo + 10),
      };
    }),
  );

  await insert(
    db,
    'customer_visits',
    CUSTOMERS.map((c, i) => ({
      id: visitIds[i], customer_id: customerIds[i], handled_by: owner(c), channel: c.channel, brand_presented: 'BOTH',
      interested_product_ids: [picks[i % picks.length].productId, picks[(i + 1) % picks.length].productId],
      visit_notes: `Outcome: ${c.outcome}`, visited_at: ago(c.daysAgo, 2), ended_at: ago(c.daysAgo, 1),
    })),
  );

  await insert(
    db,
    'customer_followups',
    FOLLOWUPS.map(([c, offset, method, time, reason, done], i) => ({
      id: sid(3, i + 1), customer_id: customerIds[c], visit_id: visitIds[c], assigned_to: owner(CUSTOMERS[c]),
      created_by: owner(CUSTOMERS[c]), due_date: istDate(offset), note: writeFollowupNote({ method, time, note: reason }),
      status: done ? 'DONE' : 'OPEN', completed_at: done ? ago(-offset) : null,
    })),
  );

  let lineNo = 0;
  let quoteNo = 0;
  for (const [i, spec] of ORDERS.entries()) {
    const c = CUSTOMERS[spec.customer];
    const tier = c.segment === 'RETAIL' || c.segment === 'ARCHITECT_DESIGNER' ? 'MRP' : 'DP';
    const inclusive = tier === 'MRP';
    const gstType = defaultGstType(c.gstin);
    const id = sid(4, i + 1);
    const days = spec.quotedDaysAgo === 13 ? 13 : Math.min(spec.quotedDaysAgo ?? 0, sinceMonday());

    await insert(db, 'orders_quotes', [
      { id, doc_type: 'DRAFT', customer_id: customerIds[spec.customer], visit_id: visitIds[spec.customer], created_by: owner(c), status: 'DRAFT', pricing_tier: tier, gst_type: gstType, created_at: ago(days, 1) },
    ]);
    await insert(
      db,
      'order_items',
      spec.lines.map(([p, qty]) => {
        const pick = picks[p];
        const base = tier === 'MRP' ? pick.mrp : pick.dp;
        const fig = lineFigures({ base, qty, discountType: null, discountValue: 0, gstRate: pick.gst, gstInclusive: inclusive });
        lineNo += 1;
        return {
          id: sid(5, lineNo), order_id: id, product_id: pick.productId, variant_id: pick.variantId, sku_snapshot: pick.sku,
          name_snapshot: pick.name, color_snapshot: pick.color, image_snapshot: pick.image, requested_qty: qty,
          base_unit_price: base, discount_type: null, discount_value: 0, net_unit_price: fig.netUnit, gst_rate: pick.gst, line_total: fig.lineTotal,
        };
      }),
    );
    // The database adds the loose-piece charge to dealer-price lines, so the header is totalled from what it stored.
    const stored = await readRows(db, 'order_items', 'requested_qty, base_unit_price, net_unit_price, gst_rate, loose_surcharge', ['order_id', [id]]);
    const totals = orderTotals(
      stored.map((l) => ({ base: Number(l.base_unit_price), qty: Number(l.requested_qty), netUnit: Number(l.net_unit_price), gstRate: Number(l.gst_rate), looseSurcharge: Number(l.loose_surcharge ?? 0) })),
      gstType,
      inclusive,
    );
    await update(db, 'orders_quotes', id, { subtotal: totals.subtotal, item_discount_total: totals.itemDiscountTotal, gst_amount: totals.gstAmount, grand_total: totals.grandTotal, balance_payable: totals.grandTotal });
    if (spec.quotedDaysAgo !== null) {
      quoteNo += 1;
      await update(db, 'orders_quotes', id, { doc_type: 'QUOTATION', doc_number: `QT-2026-900${quoteNo}`, status: 'QUOTATION_SENT' });
      await update(db, 'orders_quotes', id, { quoted_at: ago(days) }); // the status change stamped "now"
    }
  }

  const orgIds = DEALERS.map((_, i) => sid(6, i + 1));
  const loginIds = DEALERS.map((_, i) => sid(7, i + 1));
  await insert(
    db,
    'dealer_orgs',
    DEALERS.map((d, i) => ({
      id: orgIds[i], shop_name: d.firm, dealer_code: d.code, status: 'ACTIVE', contact_name: d.contact, mobile: d.mobile,
      allowed_brands: ['WESTLA', 'WONDERWOOD', 'GENERAL'], salesperson_id: staff.sales.id,
      customer_id: d.customer === null ? null : customerIds[d.customer], city: d.city, address: d.address,
      created_by: staff.sales.id, approved_by: staff.admin.id, approved_at: ago(12), status_changed_at: ago(12),
    })),
  );
  for (const [i, d] of DEALERS.entries()) {
    const { error } = await db.auth.admin.createUser({
      id: loginIds[i],
      email: `${d.code.toLowerCase()}@dealer.indfurn.local`,
      password: `${randomBytes(24).toString('base64url')}Aa1!`,
      email_confirm: true,
    });
    if (error) throw new Error(`Creating dealer login ${d.code}: ${error.message}`);
    await insert(db, 'profiles', [{ id: loginIds[i], employee_code: d.code, full_name: d.contact, phone: d.mobile, role: 'dealer_owner', dealer_org_id: orgIds[i], approval_status: 'APPROVED', is_active: true }]);
  }

  const complaintIds = COMPLAINTS.map((_, i) => sid(8, i + 1));
  const base = COMPLAINTS.map((c, i) => ({
    id: complaintIds[i], token_no: `CMP-2026-900${i + 1}`, dealer_org_id: orgIds[c.dealer], raised_by: loginIds[c.dealer],
    product_id: picks[i].productId, variant_id: picks[i].variantId, description: c.text,
    created_at: ago(c.daysAgo, 3), updated_at: ago(c.daysAgo), acknowledged_at: i ? ago(c.daysAgo, 2) : null,
  }));
  const approved = (decision: string, dealerMessage: string) => ({ status: 'APPROVED', decision, dealer_message: dealerMessage, decided_at: ago(1) });
  const picked = { picked_up_at: ago(1), picked_up_by: staff.driver.id, collector_name: staff.driver.full_name, driver_name: staff.driver.full_name, vehicle_no: 'TEST-0001', assigned_at: ago(2) };
  const states = [
    { status: 'REGISTERED' },
    { status: 'INSPECTED' },
    { ...approved('REPLACEMENT', 'A replacement chair will be exchanged for this one.'), pickup_token: randomBytes(24).toString('hex'), driver_name: staff.driver.full_name, vehicle_no: 'TEST-0001', assigned_at: ago(1) },
    { ...approved('REPAIR_SERVICE', 'Our service team will visit and repair it.'), service_mode: 'ON_SITE', charge_mode: 'FOC' },
    { ...approved('RETURN', 'The item will be collected.'), ...picked, status: 'PICKED_UP' },
    { ...approved('RETURN', 'The item will be collected.'), ...picked, status: 'PICKED_UP', received_at: ago(0, 5) },
  ];
  // One row at a time: a bulk insert would send every column for every row.
  for (const [i, row] of base.entries()) await insert(db, 'dealer_complaints', [{ ...row, ...states[i] }]);

  const assessed: [number, string][] = [[1, 'RETURN'], [2, 'REPLACEMENT'], [3, 'REPAIR_SERVICE'], [4, 'RETURN'], [5, 'RETURN']];
  await insert(
    db,
    'complaint_inspections',
    assessed.map(([i, recommendation]) => ({ complaint_id: complaintIds[i], inspector_id: staff.sales.id, recommendation, notes: 'Checked with the dealer on a call. Photos to follow.', priority: i === 1 ? 'HIGH' : 'NORMAL' })),
  );
  await insert(
    db,
    'complaint_decisions',
    assessed.slice(1).map(([i, decision]) => ({ complaint_id: complaintIds[i], priority: 'NORMAL', credit_required: decision === 'RETURN', decided_by: staff.admin.id })),
  );

  const task = (i: number, duty: string, kind: string, extra: Row = {}) => ({ complaint_id: complaintIds[i], duty: `ops_${duty}`, kind, role: kind === 'COORDINATE' ? 'VIEW' : 'OWNER', status: 'OPEN', ...extra });
  const done = (by: string) => ({ status: 'DONE', done_at: ago(0, 5), done_by: by });
  const tasks = [
    task(2, 'dispatch', 'PICKUP', { assignee: staff.driver.id }),
    task(2, 'dispatch', 'REPLACEMENT_DELIVERY'),
    task(2, 'warehouse', 'COORDINATE'),
    task(3, 'service', 'REPAIR'),
    task(3, 'dispatch', 'COORDINATE'),
    task(4, 'dispatch', 'PICKUP', done(staff.driver.id)),
    task(4, 'warehouse', 'COORDINATE'),
    // Due far ahead: an overdue return sends an alert to the real warehouse staff.
    task(4, 'receiving', 'RECEIVE', { due_at: ahead(30) }),
    task(4, 'warehouse', 'TRIAGE', { due_at: ahead(30) }),
    task(5, 'dispatch', 'PICKUP', done(staff.driver.id)),
    task(5, 'receiving', 'RECEIVE', done(staff.warehouse.id)),
    task(5, 'warehouse', 'TRIAGE', done(staff.warehouse.id)),
    task(5, 'accounts', 'ACCOUNTS'),
  ];
  for (const t of tasks) await insert(db, 'complaint_tasks', [t]);

  const recommended = (i: number, bucket: string) => ({ complaint_id: complaintIds[i], recommended_bucket: bucket, recommended_note: 'Packaging intact.', recommended_by: staff.receiving.id, recommended_at: ago(0, 6) });
  await insert(db, 'complaint_returns', [recommended(4, 'REPAIR_TO_STOCK')]);
  await insert(db, 'complaint_returns', [{ ...recommended(5, 'DIRECT_TO_STOCK'), confirmed_bucket: 'DIRECT_TO_STOCK', confirmed_by: staff.warehouse.id, confirmed_at: ago(0, 5) }]);

  await insert(db, 'dealer_wishlists', WISHLIST.map(([d, p]) => ({ profile_id: loginIds[d], dealer_org_id: orgIds[d], product_id: picks[p].productId })));
}

/* ---------------------------------------------------------------- main ---------------------------------------------- */

const label = (r: Row) => String(r.business_name ?? r.shop_name ?? r.full_name ?? r.doc_number ?? r.token_no ?? r.id);

async function survey(db: Db) {
  const customers = await readRows(db, 'customers', 'id, full_name, business_name');
  const orgs = await readRows(db, 'dealer_orgs', 'id, dealer_code, shop_name, status');
  const orders = await readRows(db, 'orders_quotes', 'id, doc_number, status, customer_id, grand_total');
  const complaints = await readRows(db, 'dealer_complaints', 'id, token_no, status, dealer_org_id');
  const isQa = (name: unknown) => String(name ?? '').startsWith('QA');
  const qaCustomers = customers.filter((c) => QA_CUSTOMERS.includes(c.id as string) && (isQa(c.business_name) || isQa(c.full_name)));
  const qaOrgs = orgs.filter((o) => QA_DEALERS.includes(o.id as string) && isQa(o.shop_name));
  const seedCustomers = customers.filter((c) => isSeed(c.id));
  const seedOrgs = orgs.filter((o) => isSeed(o.id));
  const realCustomers = customers.filter((c) => !qaCustomers.includes(c) && !seedCustomers.includes(c));
  const realOrgs = orgs.filter((o) => !qaOrgs.includes(o) && !seedOrgs.includes(o));
  return { qaCustomers, qaOrgs, seedCustomers, seedOrgs, realCustomers, realOrgs, orders, complaints };
}

async function main() {
  const args = process.argv.slice(2);
  const unknown = args.filter((a) => !['--dry-run', '--yes', '--remove'].includes(a));
  if (unknown.length) throw new Error(`Unknown option ${unknown.join(' ')}. Use --dry-run, --yes or --remove.`);
  const apply = args.includes('--yes') && !args.includes('--dry-run');
  const removing = args.includes('--remove');
  const db = connect();
  console.log(`Project: ${new URL(process.env.NEXT_PUBLIC_SUPABASE_URL!).hostname}`);
  console.log(apply ? 'WRITING to Cloud.' : 'Dry run: nothing is written.');

  const s = await survey(db);

  if (removing) {
    const scope = await collectScope(db, ids(s.seedCustomers), ids(s.seedOrgs));
    console.log(`\nTest data on Cloud to remove (${scopeSize(scope)} rows):`);
    printScope(scope);
    if (!apply || !scopeSize(scope)) return;
    const before = await fingerprint(db);
    await deleteScope(db, scope, 'us-test-remove');
    const after = await fingerprint(db);
    console.log(before === after ? `\nRemoved. Protected data unchanged:\n  ${after}` : `\nRemoved. CHECK: protected data differs.\n before:\n  ${before}\n after:\n  ${after}`);
    return;
  }

  const realIds = new Set(ids(s.realCustomers));
  const realOrgIds = new Set(ids(s.realOrgs));
  console.log('\nREAL records, never touched:');
  for (const c of s.realCustomers) {
    const docs = s.orders.filter((o) => o.customer_id === c.id).map((o) => String(o.doc_number ?? 'draft'));
    console.log(`  customer  ${label(c)} (${String(c.full_name)})${docs.length ? `: ${docs.join(', ')}` : ''}`);
  }
  for (const o of s.realOrgs) {
    const n = s.complaints.filter((c) => c.dealer_org_id === o.id).length;
    console.log(`  dealer    ${String(o.dealer_code)} ${label(o)} [${String(o.status)}]${n ? `, ${n} complaint(s)` : ''}`);
  }
  console.log(`  (${realIds.size} customers, ${realOrgIds.size} dealer firms)`);

  const qa = await collectScope(db, ids(s.qaCustomers), ids(s.qaOrgs));
  console.log(`\nOld QA rows that --yes deletes (${scopeSize(qa)} rows):`);
  for (const c of table(qa, 'customers')) console.log(`  customer  ${label(c)}`);
  for (const o of table(qa, 'dealer_orgs')) console.log(`  dealer    ${String(o.dealer_code)} ${label(o)}`);
  printScope(qa);

  const staff = await resolveStaff(db);
  const picks = await pickProducts(db, 10);
  console.log(`\nTest set that --yes inserts, and --remove --yes deletes:`);
  printPlan(picks, staff);

  const present = s.seedCustomers.length + s.seedOrgs.length;
  if (present) console.log(`\nThe test set is already on Cloud. Run --remove --yes before seeding again.`);
  if (!apply) {
    console.log(`\nProtected, read only (checked again after any write):\n  ${await fingerprint(db)}`);
    console.log('\nNothing was written.');
    return;
  }
  if (present) return;

  const takenMobiles = await readRows(db, 'customers', 'full_name', ['mobile_number', CUSTOMERS.map((_, i) => `90000800${String(i + 1).padStart(2, '0')}`)]);
  if (takenMobiles.length) throw new Error('A test mobile number is already used by a customer. Nothing was changed.');
  const takenCodes = await readRows(db, 'profiles', 'employee_code', ['employee_code', DEALERS.map((d) => d.code)]);
  if (takenCodes.length) throw new Error('A test dealer code is already in use. Nothing was changed.');

  const before = await fingerprint(db);
  await deleteScope(db, qa, 'qa-cleanup');
  try {
    await seed(db, staff, picks);
  } catch (e) {
    console.error('\nSeeding stopped part way. Clear what was written with: npx tsx scripts/seed-us-test-data.ts --remove --yes');
    throw e;
  }
  const after = await fingerprint(db);
  console.log(before === after ? `\nDone. Protected data unchanged:\n  ${after}` : `\nDone. CHECK: protected data differs.\n before:\n  ${before}\n after:\n  ${after}`);
}

main().catch((e) => {
  console.error(`\nFailed: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
