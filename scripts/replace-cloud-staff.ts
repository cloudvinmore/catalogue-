/**
 * Replaces every non-owner internal staff account on the Supabase Cloud project with the 43-person roster.
 *   npm run replace:staff                                dry run (the default): reads and prints the plan, writes nothing
 *   npx tsx scripts/replace-cloud-staff.ts --yes                     deletes the old staff and creates the 43, one-time password each
 *   npx tsx scripts/replace-cloud-staff.ts --yes --password <temp>     same, but all 43 share that temporary password (testing)
 *   [--file <path>]                                      default: staff-data/Staff List (1) (1).xlsx
 *
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local and never prints a key or a password.
 * Never touched: super_admin and dealer accounts, products, product_variants, app_settings (hero banners live there).
 * Before the first delete, --yes saves the profiles, the rows the delete would remove or unlink, and the staff photos
 * under .local-supabase/reset-backups/. Passwords go to .local-supabase/staff-initial-passwords.csv (both git-ignored).
 * If a run stops halfway, run it again: it replaces whatever non-owner staff exist at that point.
 *
 * Who gets which role is by Staff ID (ASSIGNMENTS below). A sheet with a different set of IDs is refused.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { tempPassword } from './import-staff-excel';
import { employeeEmail, STAFF_EMAIL_DOMAIN } from '../src/lib/auth/employee';
import { PERMISSIONS, effectivePermissions, type Permission, type PermissionSet } from '../src/lib/auth/permissions';
import { BLOOD_GROUPS, normalizeBloodGroup, normalizePhone, password as staffPasswordSchema } from '../src/lib/validation/employee';

// ---------------------------------------------------------------------------------------------------------------------
// Who becomes what
// ---------------------------------------------------------------------------------------------------------------------

type InternalRole = 'manager' | 'sales_staff' | 'marketing_staff' | 'ops_staff';
type Assignment = { role: InternalRole; flags: readonly Permission[]; managerCode: string | null };

const MANAGER = 'IN1015';
const EXPECTED_TOTAL = 43;
const EXPECTED_BY_ORG = { Indfurn: 32, Vinmore: 11 };
const EXPECTED_PRODUCTS = 198;
const SPOT_CHECK = ['IN1015', 'IN1025', 'IN1026', 'IN1005', 'IN1017', 'IN1033', 'IN1037', 'IN1038', 'VN1001'];

const ASSIGNMENTS = new Map<string, Assignment>();
function assign(codes: readonly string[], role: InternalRole, flags: readonly Permission[], managerCode: string | null = null) {
  for (const code of codes) {
    if (ASSIGNMENTS.has(code)) throw new Error(`${code} is assigned twice`);
    ASSIGNMENTS.set(code, { role, flags, managerCode });
  }
}

assign([MANAGER], 'manager', ['manage_team', 'view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_products', 'manage_media']);
assign(['IN1007', 'IN1008', 'IN1022', 'IN1027', 'IN1029', 'IN1030', 'IN1031'], 'sales_staff', ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders'], MANAGER);
assign(['IN1033'], 'marketing_staff', ['view_catalogue', 'manage_media'], MANAGER);
assign(['IN1025'], 'ops_staff', ['view_catalogue', 'ops_service']);
assign(['IN1026'], 'ops_staff', ['view_catalogue', 'ops_warehouse']);
assign(['IN1005'], 'ops_staff', ['view_catalogue', 'ops_dispatch']);
assign(['IN1017'], 'ops_staff', ['view_catalogue', 'ops_receiving']);
// Delivery / drivers and warehouse team: no desk duty.
assign(['IN1002', 'IN1009', 'IN1003', 'IN1006', 'IN1011', 'IN1032', 'IN1034', 'IN1035', 'IN1038', 'IN1041'], 'ops_staff', ['view_catalogue']);
assign(['IN1037', 'IN1004', 'IN1016', 'IN1028', 'IN1036'], 'ops_staff', ['view_catalogue', 'ops_accounts']);
// Indfurn support / unassigned, and Vinmore production: no desk duty, active so their ID card verifies.
assign(['IN1001', 'IN1039', 'IN1040', 'IN1042'], 'ops_staff', ['view_catalogue']);
assign(['VN1001', 'VN1003', 'VN1005', 'VN1006', 'VN1007', 'VN1008', 'VN1009', 'VN1010', 'VN1012', 'VN1014', 'VN1015'], 'ops_staff', ['view_catalogue']);

// ---------------------------------------------------------------------------------------------------------------------
// Reading Sheet1
// ---------------------------------------------------------------------------------------------------------------------

type Person = {
  employee_code: string;
  full_name: string;
  designation: string | null;
  organisation: 'Indfurn' | 'Vinmore';
  department: string | null;
  doj: string | null;
  blood_group: string | null;
  phone: string | null;
  emergency_phone: string | null;
  role: InternalRole;
  managerCode: string | null;
  permissions: PermissionSet;
};

const COLUMNS = {
  name: 'staff name',
  id: 'staff id',
  designation: 'designation',
  organisation: 'organisation',
  department: 'department',
  doj: 'doj',
  blood: 'blood group',
  phone: 'phone no',
  em: 'em no',
} as const;
type Column = keyof typeof COLUMNS;

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());

function readDate(cell: unknown): string | null {
  if (typeof cell === 'number' && cell > 1 && cell < 80000) return new Date(Math.round((cell - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
  const t = text(cell);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  const iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : t;
  return /^\d{4}-\d{2}-\d{2}$/.test(iso) && !Number.isNaN(Date.parse(iso)) ? iso : null;
}

function readPhone(cell: unknown): string | null {
  const digits = normalizePhone(typeof cell === 'number' ? cell.toFixed(0) : text(cell));
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}

function readSheet(file: string): { people: Person[]; warnings: string[]; errors: string[]; blankRows: number } {
  const out = { people: [] as Person[], warnings: [] as string[], errors: [] as string[], blankRows: 0 };
  const sheet = XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: false }).Sheets.Sheet1;
  if (!sheet) {
    out.errors.push('The workbook has no sheet called Sheet1.');
    return out;
  }
  const grid = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: null });
  const header = (grid[0] ?? []).map((h) => text(h).toLowerCase());
  const at = (cells: unknown[], k: Column) => cells[header.indexOf(COLUMNS[k])] ?? null;
  for (const name of Object.values(COLUMNS)) if (!header.includes(name)) out.errors.push(`Missing column: ${name}`);
  if (out.errors.length) return out;

  const seen = new Set<string>();
  grid.slice(1).forEach((cells, i) => {
    const row = `Row ${i + 2}`;
    const code = text(at(cells, 'id')).toUpperCase();
    const fullName = text(at(cells, 'name'));
    if (!code && !fullName) {
      out.blankRows++;
      return;
    }
    if (!/^(IN|VN)\d{4}$/.test(code)) return void out.errors.push(`${row}: Staff ID "${code || '(empty)'}" is not INxxxx or VNxxxx.`);
    if (seen.has(code)) return void out.errors.push(`${row}: ${code} appears twice.`);
    seen.add(code);
    if (fullName.length < 2) return void out.errors.push(`${row} (${code}): name is missing.`);
    const who = ASSIGNMENTS.get(code);
    if (!who) return void out.errors.push(`${row}: ${code} has no role assigned in ASSIGNMENTS.`);

    // A filled cell that cannot be read stops the run: "imported as empty" would silently lose it.
    const optional = <T>(k: Column, read: (cell: unknown) => T | null): T | null => {
      const cell = at(cells, k);
      const value = read(cell);
      if (value === null && text(cell)) out.errors.push(`${code}: "${COLUMNS[k]}" holds "${text(cell)}", which could not be read.`);
      return value;
    };

    const rawOrg = text(at(cells, 'organisation'));
    let organisation: Person['organisation'];
    if (!rawOrg) {
      organisation = code.startsWith('VN') ? 'Vinmore' : 'Indfurn';
      out.warnings.push(`${code}: organisation is blank, using ${organisation} (from the Staff ID).`);
    } else if (rawOrg === 'Indfurn' || rawOrg === 'Vinmore') organisation = rawOrg;
    else return void out.errors.push(`${code}: organisation "${rawOrg}" is neither Indfurn nor Vinmore.`);

    const permissions = Object.fromEntries(PERMISSIONS.map((k) => [k, who.flags.includes(k)])) as PermissionSet;
    const department = text(at(cells, 'department')) || null;
    const kept = effectivePermissions(who.role, department, permissions);
    const clamped = PERMISSIONS.filter((k) => permissions[k] !== kept[k]);
    if (clamped.length) out.errors.push(`${code}: the ${who.role} / ${department} ceiling would change ${clamped.join(', ')}.`);

    out.people.push({
      employee_code: code,
      full_name: fullName,
      designation: text(at(cells, 'designation')) || null,
      organisation,
      department,
      doj: optional('doj', readDate),
      blood_group: optional('blood', (c) => {
        const v = normalizeBloodGroup(text(c));
        return (BLOOD_GROUPS as readonly string[]).includes(v) ? v : null;
      }),
      phone: optional('phone', readPhone),
      emergency_phone: optional('em', readPhone),
      role: who.role,
      managerCode: who.managerCode,
      permissions,
    });
  });

  for (const code of ASSIGNMENTS.keys()) if (!seen.has(code)) out.errors.push(`${code} is expected but is not in the sheet.`);
  if (!out.errors.length && out.people.length !== EXPECTED_TOTAL) out.errors.push(`Expected ${EXPECTED_TOTAL} people, read ${out.people.length}.`);

  for (const [field, label] of [['phone', 'phone number'], ['emergency_phone', 'emergency number']] as const) {
    const holders = new Map<string, string[]>();
    for (const p of out.people) if (p[field]) holders.set(p[field], [...(holders.get(p[field]) ?? []), p.employee_code]);
    for (const [number, codes] of holders) if (codes.length > 1) out.warnings.push(`${codes.join(' and ')} share the ${label} ${number} (allowed).`);
  }
  for (const p of out.people) {
    const empty = (['designation', 'department', 'doj', 'blood_group', 'phone', 'emergency_phone'] as const).filter((k) => !p[k]);
    if (empty.length) out.warnings.push(`${p.employee_code}: blank in the sheet, stored empty: ${empty.join(', ')}.`);
  }
  return out;
}

function printPlan(people: readonly Person[]) {
  const duties = (p: Person) => {
    if (p.role === 'manager') return 'team, customers, orders, MRP+DP, products, media';
    if (p.role === 'sales_staff') return 'customers, orders, MRP+DP';
    if (p.role === 'marketing_staff') return 'media, no prices';
    const on = PERMISSIONS.filter((k) => k.startsWith('ops_') && p.permissions[k]).map((k) => k.slice(4));
    return on.length ? on.join(', ') : 'none (QR pickup)';
  };
  const head = ['ID', 'Name', 'Org', 'Dept', 'Role', 'Duties', 'Manager', 'Phone', 'EM NO', 'Blood', 'DOJ'];
  const rows = people.map((p) => [
    p.employee_code, p.full_name, p.organisation, p.department ?? '-', p.role, duties(p), p.managerCode ?? 'owner',
    p.phone ?? '-', p.emergency_phone ?? '-', p.blood_group ?? '-', p.doj ?? '-',
  ]);
  const width = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r: readonly string[]) => r.map((c, i) => c.padEnd(width[i])).join('  ').trimEnd();
  console.log(line(head));
  console.log(width.map((w) => '-'.repeat(w)).join('  '));
  for (const r of rows) console.log(line(r));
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
type Row = Record<string, unknown>;
type ProfileRow = Row & { id: string; role: string; employee_code: string | null; full_name: string; is_active: boolean; approval_status: string; avatar_path: string | null };
type AuthUser = { id: string; email: string };

const BUCKET = 'staff-avatars';
const DEALER_FOLDERS = /^(dealer-logos|dealer-staff-avatars)\//;
const PROTECTED_ROLES = ['super_admin', 'dealer_owner', 'dealer_staff'];
const KNOWN_ROLES = [...PROTECTED_ROLES, 'manager', 'sales_staff', 'marketing_staff', 'ops_staff', 'warehouse_staff', 'production_staff', 'accounts_staff', 'security_staff'];
const LOCKED = ['PI_LOCKED', 'ADVANCE_PAID', 'FULLY_PAID'];

/** Every column that references profiles(id), by what Postgres does to it when the person is deleted. */
const ROWS_DELETED: readonly (readonly [string, string])[] = [
  ['customer_followups', 'assigned_to'],
  ['price_audit_logs', 'actor_id'],
  ['lookbook_shares', 'prepared_by'],
  ['complaint_inspections', 'inspector_id'],
  ['staff_requests', 'target_manager_id'],
  ['stock_checks', 'requested_by'],
  ['share_logs', 'dealer_user_id'],
  ['dealer_enquiries', 'sent_by'],
  ['dealer_complaints', 'raised_by'],
  ['dealer_invites', 'profile_id'],
  ['dealer_pricing', 'profile_id'],
  ['dealer_staff_photos', 'profile_id'],
  ['user_passkeys', 'user_id'],
  ['webauthn_challenges', 'user_id'],
  ['staff_devices', 'profile_id'],
  ['staff_device_settings', 'profile_id'],
  ['auth_device_sessions', 'profile_id'],
  ['push_subscriptions', 'profile_id'],
  ['user_notifications', 'profile_id'],
];
/** Sign-in material: counted, but not copied into the backup file. */
const NOT_BACKED_UP = new Set(['user_passkeys', 'webauthn_challenges', 'staff_devices', 'staff_device_settings', 'auth_device_sessions', 'push_subscriptions']);

const LINKS_CLEARED: readonly (readonly [string, string])[] = [
  ['profiles', 'assigned_salesman_id'],
  ['customers', 'assigned_salesman_id'],
  ['customers', 'created_by'],
  ['customer_visits', 'handled_by'],
  ['customer_visits', 'handed_over_from'],
  ['customer_followups', 'created_by'],
  ['orders_quotes', 'created_by'],
  ['orders_quotes', 'verified_by'],
  ['orders_quotes', 'delivered_by'],
  ['orders_quotes', 'discount_approval_requested_by'],
  ['orders_quotes', 'discount_approved_by'],
  ['order_payments', 'recorded_by'],
  ['order_payments', 'verified_by'],
  ['despatch_passes', 'issued_by'],
  ['despatch_passes', 'exited_by'],
  ['despatch_passes', 'sent_by'],
  ['gate_vehicle_logs', 'logged_by'],
  ['damage_claims', 'logged_by'],
  ['damage_claims', 'reviewed_by'],
  ['products', 'submitted_by'],
  ['product_update_requests', 'submitted_by'],
  ['product_update_requests', 'reviewed_by'],
  ['staff_requests', 'submitted_by'],
  ['staff_requests', 'reviewed_by'],
  ['stock_checks', 'responded_by'],
  ['staff_devices', 'created_by'],
  ['device_block_events', 'profile_id'],
  ['device_pairing_codes', 'created_by'],
  ['dealer_orgs', 'salesperson_id'],
  ['dealer_orgs', 'approved_by'],
  ['dealer_orgs', 'created_by'],
  ['dealer_invites', 'created_by'],
  ['dealer_invites', 'salesperson_id'],
  ['dealer_pricing', 'updated_by'],
  ['dealer_enquiries', 'recipient_id'],
  ['dealer_complaints', 'picked_up_by'],
  ['dealer_complaints', 'registered_by'],
  ['complaint_decisions', 'decided_by'],
  ['complaint_tasks', 'assignee'],
  ['complaint_tasks', 'done_by'],
  ['complaint_returns', 'recommended_by'],
  ['complaint_returns', 'confirmed_by'],
];

function fail(what: string, error: { message?: string; code?: string } | null): never {
  throw new Error(`${what}: ${error?.message || error?.code || 'request failed'}`);
}

async function readAll(db: Db, table: string): Promise<Row[]> {
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await db.from(table).select('*').range(rows.length, rows.length + 999);
    if (error) fail(`Reading ${table}`, error);
    if (!data.length) return rows;
    rows.push(...(data as Row[]));
  }
}

/** Rows of `table` whose `column` names one of `ids`. A table or column this project does not have counts as empty. */
async function rowsPointingAt(db: Db, table: string, column: string, ids: readonly string[]): Promise<Row[]> {
  if (!ids.length) return [];
  const rows: Row[] = [];
  for (;;) {
    const { data, error } = await db.from(table).select('*').in(column, [...ids]).range(rows.length, rows.length + 999);
    if (error) {
      if (['42P01', 'PGRST205', '42703', 'PGRST204'].includes(error.code)) return [];
      fail(`Reading ${table}.${column}`, error);
    }
    if (!data.length) return rows;
    rows.push(...(data as Row[]));
  }
}

async function listAuthUsers(db: Db): Promise<AuthUser[]> {
  const users: AuthUser[] = [];
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) fail('Listing logins', error);
    if (!data.users.length) return users;
    users.push(...data.users.map((u) => ({ id: u.id, email: (u.email ?? '').toLowerCase() })));
  }
}

async function listFiles(db: Db, prefix = ''): Promise<string[]> {
  const files: string[] = [];
  for (let offset = 0; ; ) {
    const { data, error } = await db.storage.from(BUCKET).list(prefix, { limit: 1000, offset, sortBy: { column: 'name', order: 'asc' } });
    if (error) fail(`Listing ${BUCKET}/${prefix}`, error);
    if (!data.length) return files;
    for (const entry of data) {
      const full = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) files.push(...(await listFiles(db, full)));
      else files.push(full);
    }
    offset += data.length;
  }
}

const fingerprint = (rows: Row[]) =>
  createHash('sha256')
    .update(rows.map((r) => JSON.stringify(Object.fromEntries(Object.entries(r).sort(([a], [b]) => a.localeCompare(b))))).sort().join('\n'))
    .digest('hex');

async function survey(db: Db, people: readonly Person[]) {
  const profiles = (await readAll(db, 'profiles')) as ProfileRow[];
  const unknown = [...new Set(profiles.map((p) => p.role))].filter((r) => !KNOWN_ROLES.includes(r));
  if (unknown.length) throw new Error(`Unrecognised role(s) on profiles: ${unknown.join(', ')}. Nothing was touched.`);

  const owners = profiles.filter((p) => p.role === 'super_admin');
  const doomed = profiles.filter((p) => !PROTECTED_ROLES.includes(p.role));
  const ids = doomed.map((p) => p.id);
  const idSet = new Set(ids);
  const profileIds = new Set(profiles.map((p) => p.id));
  const users = await listAuthUsers(db);

  // A staff address with no profile behind it (an interrupted earlier run) would block creating that Staff ID.
  const newEmails = new Set(people.map((p) => employeeEmail(p.employee_code)));
  const orphans = users.filter((u) => !profileIds.has(u.id) && newEmails.has(u.email));
  const otherOrphans = users.filter((u) => !profileIds.has(u.id) && u.email.endsWith(`@${STAFF_EMAIL_DOMAIN}`) && !newEmails.has(u.email));

  const files = await listFiles(db);
  const keepPaths = new Set(profiles.filter((p) => !idSet.has(p.id)).map((p) => p.avatar_path).filter(Boolean));
  const theirPaths = new Set(doomed.map((p) => p.avatar_path).filter(Boolean));
  const photos = files.filter(
    (f) => !DEALER_FOLDERS.test(f) && !keepPaths.has(f) && (theirPaths.has(f) || ids.some((id) => f.startsWith(`${id}/`) || f.startsWith(`${id}.`))),
  );

  const deletedRows: Record<string, Row[]> = {};
  for (const [table, column] of ROWS_DELETED) {
    const rows = await rowsPointingAt(db, table, column, ids);
    if (rows.length) deletedRows[`${table}.${column}`] = rows;
  }
  const clearedRows: Record<string, Row[]> = {};
  for (const [table, column] of LINKS_CLEARED) {
    const rows = await rowsPointingAt(db, table, column, ids);
    if (rows.length) clearedRows[`${table}.${column}`] = rows;
  }

  const blockers: string[] = [];
  if (!owners.some((p) => p.is_active && p.approval_status === 'APPROVED')) blockers.push('There is no active, approved super_admin (Owner) account.');
  const protectedCodes = new Set(profiles.filter((p) => !idSet.has(p.id)).map((p) => (p.employee_code ?? '').toUpperCase()));
  const protectedEmails = new Set(users.filter((u) => profileIds.has(u.id) && !idSet.has(u.id)).map((u) => u.email));
  for (const p of people) {
    if (protectedCodes.has(p.employee_code) || protectedEmails.has(employeeEmail(p.employee_code))) blockers.push(`${p.employee_code} is already used by an owner or dealer account, which this script never touches.`);
  }
  const locked = [...(clearedRows['orders_quotes.created_by'] ?? []), ...(clearedRows['orders_quotes.verified_by'] ?? [])].filter((o) => LOCKED.includes(String(o.status)));
  if (locked.length) blockers.push(`${new Set(locked.map((o) => o.id)).size} locked PI(s) name a staff member as maker or verifier. The database refuses to unlink a locked PI, so that person cannot be deleted.`);

  const products = await readAll(db, 'products');
  const variants = await readAll(db, 'product_variants');
  const settings = await readAll(db, 'app_settings');

  return {
    owners, doomed, users, orphans, otherOrphans, files, photos, deletedRows, clearedRows, blockers,
    ownerPrint: fingerprint(owners),
    dealerProfiles: profiles.filter((p) => p.role === 'dealer_owner' || p.role === 'dealer_staff').length,
    products: { count: products.length, print: fingerprint(products), withoutLink: fingerprint(products.map((r) => ({ ...r, submitted_by: null, updated_at: null }))) },
    variants: { count: variants.length, print: fingerprint(variants) },
    settings: { count: settings.length, print: fingerprint(settings) },
  };
}

type Survey = Awaited<ReturnType<typeof survey>>;

function printSurvey(s: Survey) {
  const active = s.owners.filter((p) => p.is_active).length;
  console.log('\nSafety preflight');
  console.log(`  Owner accounts (super_admin), excluded from deletion: ${s.owners.map((p) => p.employee_code).join(', ') || 'NONE'} (${active} active)`);
  console.log(`  Owners to be touched: 0`);
  console.log(`  Dealer profiles, excluded from deletion: ${s.dealerProfiles}`);
  console.log(`  Products to be deleted: 0 (there are ${s.products.count}, with ${s.variants.count} colours)`);
  if (s.products.count !== EXPECTED_PRODUCTS) console.log(`  NOTE: expected ${EXPECTED_PRODUCTS} products. The run checks that the number does not change.`);

  console.log(`\nNon-owner internal profiles to DELETE: ${s.doomed.length}`);
  const byRole = new Map<string, string[]>();
  for (const p of s.doomed) {
    const k = `${p.role}${p.is_active ? '' : ' (inactive)'}`;
    byRole.set(k, [...(byRole.get(k) ?? []), p.employee_code ?? p.id]);
  }
  for (const [k, codes] of [...byRole].sort()) console.log(`  ${String(codes.length).padStart(3)}  ${k}: ${codes.sort().join(', ')}`);
  if (s.orphans.length) console.log(`  Also: ${s.orphans.length} staff login(s) with no profile, holding a new Staff ID: ${s.orphans.map((u) => u.email.split('@')[0].toUpperCase()).join(', ')}`);
  if (s.otherOrphans.length) console.log(`  Left alone: ${s.otherOrphans.length} staff login(s) with no profile and an ID not in the roster: ${s.otherOrphans.map((u) => u.email.split('@')[0].toUpperCase()).join(', ')}`);

  console.log(`\nFiles to delete from ${BUCKET}: ${s.photos.length} of ${s.files.length} in the bucket (${s.files.length - s.photos.length} left in place)`);

  console.log('\nRows Postgres deletes along with those accounts');
  const deleted = Object.entries(s.deletedRows);
  if (!deleted.length) console.log('  none');
  for (const [k, rows] of deleted) console.log(`  ${String(rows.length).padStart(5)}  ${k}${NOT_BACKED_UP.has(k.split('.')[0]) ? '  (sign-in data, not in the backup)' : '  (saved in the backup)'}`);

  console.log('\nRows that stay but lose their link to the person (column set to empty)');
  const cleared = Object.entries(s.clearedRows);
  if (!cleared.length) console.log('  none');
  for (const [k, rows] of cleared) console.log(`  ${String(rows.length).padStart(5)}  ${k}  (saved in the backup)`);

  if (s.blockers.length) {
    console.log('\nBLOCKED. --yes would delete nothing until these are solved:');
    for (const b of s.blockers) console.log(`  - ${b}`);
  }
}

async function backup(db: Db, s: Survey, stamp: string): Promise<string> {
  const dir = path.resolve('.local-supabase', 'reset-backups');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `staff-before-replace-${stamp}.json`);
  const deletedRows = Object.fromEntries(Object.entries(s.deletedRows).filter(([k]) => !NOT_BACKED_UP.has(k.split('.')[0])));
  fs.writeFileSync(file, JSON.stringify({ takenAt: new Date().toISOString(), profiles: [...s.owners, ...s.doomed], deletedRows, clearedRows: s.clearedRows }, null, 2), { mode: 0o600 });
  console.log(`  profiles and affected rows: ${file}`);

  const photoDir = path.join(dir, `staff-before-replace-${stamp}-photos`);
  for (const f of s.photos) {
    const { data, error } = await db.storage.from(BUCKET).download(f);
    if (error || !data) fail(`Backing up photo ${f}. Nothing has been deleted`, error);
    const target = path.join(photoDir, ...f.split('/'));
    if (!target.startsWith(photoDir + path.sep)) throw new Error(`Unexpected file name in ${BUCKET}: ${f}. Nothing has been deleted.`);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, Buffer.from(await data.arrayBuffer()));
  }
  if (s.photos.length) console.log(`  ${s.photos.length} staff photo(s): ${photoDir}`);
  return dir;
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function writeCredentials(people: readonly Person[], passwords: Map<string, string>, backupDir: string, stamp: string): string {
  const file = path.resolve('.local-supabase', 'staff-initial-passwords.csv');
  if (fs.existsSync(file)) fs.copyFileSync(file, path.join(backupDir, `staff-initial-passwords-before-${stamp}.csv`));
  const cols = ['employee_code', 'full_name', 'role', 'department', 'active', 'temp_password', 'created_at'];
  const now = new Date().toISOString();
  const lines = [cols.join(','), ...people.map((p) => [p.employee_code, p.full_name, p.role, p.department ?? '', true, passwords.get(p.employee_code), now].map(csvCell).join(','))];
  fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
  return file;
}

async function deleteOld(db: Db, s: Survey) {
  // Managers last, so deleting them does not first rewrite manager_id on rows that are about to go anyway.
  const order = [...s.doomed].sort((a, b) => Number(a.role === 'manager') - Number(b.role === 'manager'));
  for (const p of order) {
    const { error } = await db.auth.admin.deleteUser(p.id);
    if (!error) continue;
    if (error.status !== 404) fail(`Deleting ${p.employee_code ?? p.id}. Fix this, then run --yes again`, error);
    // A profile whose login is already gone.
    const gone = await db.from('profiles').delete().eq('id', p.id).not('role', 'in', `(${PROTECTED_ROLES.join(',')})`);
    if (gone.error) fail(`Deleting the profile of ${p.employee_code ?? p.id}`, gone.error);
  }
  for (const u of s.orphans) {
    const { error } = await db.auth.admin.deleteUser(u.id);
    if (error) fail(`Deleting the leftover login ${u.email}`, error);
  }
  console.log(`  deleted ${s.doomed.length} account(s)${s.orphans.length ? ` and ${s.orphans.length} leftover login(s)` : ''}`);

  for (let i = 0; i < s.photos.length; i += 100) {
    const { error } = await db.storage.from(BUCKET).remove(s.photos.slice(i, i + 100));
    if (error) fail(`Deleting files from ${BUCKET}`, error);
  }
  if (s.photos.length) console.log(`  deleted ${s.photos.length} staff photo(s)`);

  const { data, error } = await db.from('profiles').select('employee_code').not('role', 'in', `(${PROTECTED_ROLES.join(',')})`);
  if (error) fail('Checking that the old staff are gone', error);
  if (data.length) throw new Error(`${data.length} non-owner internal profile(s) still exist (${data.map((p) => p.employee_code).join(', ')}). Nothing new was created.`);
  console.log('  0 non-owner internal profiles remain');
}

async function createAll(db: Db, people: readonly Person[], passwords: Map<string, string>) {
  const ids = new Map<string, string>();
  async function create(p: Person) {
    const code = p.employee_code;
    const managerId = p.managerCode ? (ids.get(p.managerCode) ?? null) : null;
    if (p.managerCode && !managerId) throw new Error(`${code}: manager ${p.managerCode} was not created.`);
    const made = await db.auth.admin.createUser({ email: employeeEmail(code), password: passwords.get(code)!, email_confirm: true, user_metadata: { employee_code: code } });
    if (made.error || !made.data.user) fail(`${code}: creating the login`, made.error);
    const id = made.data.user.id;
    const inserted = await db.from('profiles').insert({
      id,
      employee_code: code,
      full_name: p.full_name,
      designation: p.designation,
      organisation: p.organisation,
      department: p.department,
      doj: p.doj,
      blood_group: p.blood_group,
      phone: p.phone,
      emergency_phone: p.emergency_phone,
      role: p.role,
      manager_id: managerId,
      permissions: p.permissions,
      approval_status: 'APPROVED',
      is_active: true,
      must_change_password: true,
    });
    if (inserted.error) {
      await db.auth.admin.deleteUser(id);
      fail(`${code}: saving the profile`, inserted.error);
    }
    ids.set(code, id);
    console.log(`  ${String(ids.size).padStart(2)}/${people.length}  ${code}  ${p.role}`);
  }
  console.log('Pass 1: Sales Manager');
  for (const p of people.filter((x) => x.employee_code === MANAGER)) await create(p);
  console.log('Pass 2: everyone else');
  for (const p of people.filter((x) => x.employee_code !== MANAGER)) await create(p);
}

async function verify(db: Db, people: readonly Person[], before: Survey): Promise<boolean> {
  const after = await survey(db, people);
  const byCode = new Map(after.doomed.map((p) => [p.employee_code, p]));
  let ok = true;
  const check = (pass: boolean, label: string) => {
    if (!pass) ok = false;
    console.log(`  ${pass ? 'PASS' : 'FAIL'}  ${label}`);
  };

  console.log('\nVerification, read back from Cloud');
  check(after.owners.length === before.owners.length && after.ownerPrint === before.ownerPrint, `Owner unchanged and active (${after.owners.map((p) => p.employee_code).join(', ')})`);
  check(after.doomed.length === EXPECTED_TOTAL, `${EXPECTED_TOTAL} non-owner internal staff (found ${after.doomed.length})`);
  for (const [org, n] of Object.entries(EXPECTED_BY_ORG)) {
    const found = after.doomed.filter((p) => p.organisation === org).length;
    check(found === n, `${n} ${org} (found ${found})`);
  }
  const leaky = after.doomed.filter((p) => {
    const flags = (p.permissions ?? {}) as Record<string, unknown>;
    return (p.role === 'ops_staff' || p.role === 'marketing_staff') && (flags.view_mrp === true || flags.view_dp === true);
  });
  check(!leaky.length, `0 Team or Digital Marketing accounts hold view_mrp or view_dp${leaky.length ? `: ${leaky.map((p) => p.employee_code).join(', ')}` : ''}`);

  const managerId = byCode.get(MANAGER)?.id ?? null;
  const wrong: string[] = [];
  for (const p of people) {
    const row = byCode.get(p.employee_code);
    if (!row) {
      wrong.push(`${p.employee_code}: missing`);
      continue;
    }
    const flags = (row.permissions ?? {}) as Record<string, unknown>;
    const expected: Row = {
      full_name: p.full_name, designation: p.designation, organisation: p.organisation, department: p.department, doj: p.doj,
      blood_group: p.blood_group, phone: p.phone, emergency_phone: p.emergency_phone, role: p.role,
      manager_id: p.managerCode ? managerId : null, approval_status: 'APPROVED', is_active: true,
    };
    const fields = Object.entries(expected).filter(([k, v]) => (row[k] ?? null) !== v).map(([k]) => k);
    fields.push(...PERMISSIONS.filter((k) => (flags[k] === true) !== p.permissions[k]).map((k) => `permissions.${k}`));
    if (fields.length) wrong.push(`${p.employee_code}: ${fields.join(', ')}`);
  }
  for (const code of SPOT_CHECK) check(!wrong.some((w) => w.startsWith(`${code}:`)), `${code} phone, emergency_phone, blood_group, doj, organisation, permissions`);
  check(!wrong.length, `every field of all ${EXPECTED_TOTAL} people matches the sheet${wrong.length ? `\n          ${wrong.join('\n          ')}` : ''}`);

  check(after.products.count === before.products.count, `products count unchanged (${before.products.count} before, ${after.products.count} now)`);
  if (after.products.count !== EXPECTED_PRODUCTS) console.log(`  NOTE  products count is ${after.products.count}, not the expected ${EXPECTED_PRODUCTS}`);
  check(after.products.withoutLink === before.products.withoutLink, 'product contents unchanged (ignoring submitted_by and updated_at)');
  check(after.variants.print === before.variants.print, `product_variants unchanged (${after.variants.count})`);
  check(after.settings.print === before.settings.print, 'app_settings unchanged, hero banners included');
  return ok;
}

// ---------------------------------------------------------------------------------------------------------------------

function parseArgs(argv: readonly string[]) {
  let execute = false;
  let dryRun = false;
  let file = path.join('staff-data', 'Staff List (1) (1).xlsx');
  let password: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') execute = true;
    else if (a === '--dry-run') dryRun = true;
    else if (a === '--file' || a === '--password') {
      const value = argv[++i];
      if (!value || value.startsWith('--')) throw new Error(`${a} needs a value.`);
      if (a === '--file') file = value;
      else password = value;
    } else throw new Error(`Unknown option "${a}". Usage: npx tsx scripts/replace-cloud-staff.ts [--dry-run | --yes] [--password <temp>] [--file <path>]`);
  }
  if (execute && dryRun) throw new Error('Use --dry-run or --yes, not both.');
  if (password !== undefined) {
    const ok = staffPasswordSchema.safeParse(password);
    if (!ok.success) throw new Error(`--password: ${ok.error.issues[0]?.message ?? 'not accepted'}`);
  }
  return { execute, file: path.resolve(file), password };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!fs.existsSync(opts.file)) throw new Error(`Cannot find ${opts.file}`);
  const { db, host } = connect();
  console.log(`Project: ${host}`);
  console.log(`Roster:  ${path.relative(process.cwd(), opts.file)}`);
  console.log(opts.execute ? 'Mode:    REPLACE STAFF (--yes)' : 'Mode:    dry run. Nothing will be written.');

  const sheet = readSheet(opts.file);
  console.log(`\n${sheet.people.length} people read, ${sheet.blankRows} blank separator row(s) skipped\n`);
  if (sheet.people.length) printPlan(sheet.people);
  if (sheet.warnings.length) {
    console.log(`\nWarnings (none of these stop the import)`);
    for (const w of sheet.warnings) console.log(`  - ${w}`);
  }
  if (sheet.errors.length) {
    for (const e of sheet.errors) console.error(`error: ${e}`);
    throw new Error(`${sheet.errors.length} problem(s) in the sheet. Nothing was touched.`);
  }

  const before = await survey(db, sheet.people);
  printSurvey(before);

  if (!opts.execute) {
    console.log('\nDry run finished. Nothing was written. To replace the staff:\n  npx tsx scripts/replace-cloud-staff.ts --yes');
    if (before.blockers.length) process.exitCode = 1;
    return;
  }
  if (before.blockers.length) throw new Error('Nothing was deleted.');

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  console.log('\n1. Backup');
  const backupDir = await backup(db, before, stamp);
  console.log('\n2. Delete the old staff');
  await deleteOld(db, before);
  console.log(`\n3. Create the ${EXPECTED_TOTAL} new staff`);
  // Written before the first account exists, so a run that stops halfway has not created a login nobody knows the password of.
  const passwords = new Map(sheet.people.map((p) => [p.employee_code, opts.password ?? tempPassword()]));
  const csv = writeCredentials(sheet.people, passwords, backupDir, stamp);
  await createAll(db, sheet.people, passwords);

  if (!(await verify(db, sheet.people, before))) throw new Error('One or more checks failed, see FAIL above.');
  console.log(`\nDone. Logins: ${csv}\nEveryone signs in on /login with their Staff ID and is asked to choose a new password.`);
}

main().catch((e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
