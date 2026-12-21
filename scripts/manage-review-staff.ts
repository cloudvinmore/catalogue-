/**
 * Twelve "Review" logins on the Supabase Cloud project for admin / UI review: one per role and INDFURN Team duty, created and removed again.
 *
 *   npx tsx scripts/manage-review-staff.ts                              dry run (default): reads Cloud, writes nothing
 *   npx tsx scripts/manage-review-staff.ts --yes [--password <value>]   creates / updates EMP-800 .. EMP-811 (default password pass@123)
 *   npx tsx scripts/manage-review-staff.ts --remove                     dry run of the removal: shows what each account is still linked to
 *   npx tsx scripts/manage-review-staff.ts --remove --yes               deletes EMP-800 .. EMP-811 that nothing real depends on
 *
 * SAFETY: the script can only ever name the twelve fixed codes EMP-800 .. EMP-811. Every row it would touch must be a profile
 * whose full name starts with "Review ". EMP-800 is the only code that may be a super_admin (and then only "Review Admin");
 * any other super_admin, a dealer role, a name that does not start with "Review ", or a code outside the range stops the run
 * before a write. Real staff (IN*, VN*, the real owner, EMP-001 ..), the "Sevak" QA accounts (EMP-901 ..), products, prices,
 * customers and orders are never read for change. Reviewers are NOT forced to change the password (must_change_password = false).
 * Reads NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY from .env.local, refuses anything that is not a *.supabase.co
 * project, never prints a key.
 *
 * Before any Cloud call the twelve definitions are checked against the app's own rules (effectivePermissions, opsFunctions,
 * canHandleReturnPickup, canApproveDealers, canInviteDealers, getHomeRouteForUser, staffDoorFor, roleAllowedInPortal,
 * STAFF_ID_SCAN_RE): a definition that does not resolve to what is written below stops the run with nothing touched.
 */
import { config } from 'dotenv';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { STAFF_ID_SCAN_RE, employeeEmail, parseEmployeeQr } from '../src/lib/auth/employee';
import {
  OPS_DUTIES,
  PERMISSIONS,
  canApproveDealers,
  canHandleReturnPickup,
  canInviteDealers,
  effectivePermissions,
  getHomeRouteForUser,
  opsFunctions,
  type OpsFunction,
  type Permission,
  type PermissionSet,
} from '../src/lib/auth/permissions';
import { roleAllowedInPortal, staffDoorFor } from '../src/lib/auth/portal';
import { password as staffPasswordSchema } from '../src/lib/validation/employee';

config({ path: '.env.local', quiet: true });

const DEFAULT_PASSWORD = 'pass@123';
const NAME_PREFIX = 'Review ';
const ADMIN_CODE = 'EMP-800';
const DEALER_ROLES = ['dealer_owner', 'dealer_staff'];
const NEVER_ROLES = ['super_admin', ...DEALER_ROLES];
// Same key as src/lib/auth/attempts.ts (server-only, so it cannot be imported here).
const signInKey = (code: string) => `signin:${code.trim().toUpperCase()}`.slice(0, 120);

type Rv = {
  code: string;
  name: string;
  role: 'super_admin' | 'manager' | 'sales_staff' | 'marketing_staff' | 'ops_staff';
  department: string;
  designation: string;
  phone: string;
  /** Flags exactly as the brief lists them; everything else is stored false. */
  on: readonly Permission[];
  reportsTo: string | null;
  /** What the app's own rules must say about this login (checked before anything is written). */
  expect: { fn: OpsFunction[]; pickup: boolean; approveDealers: boolean; inviteDealers: boolean; home: string; door: string };
};

const SALES = 'Sales & Marketing';
const WAREHOUSE = 'Warehouse & Logistics';
const ADMIN = 'Accounts & Admin';
const NO_DEALERS = { approveDealers: false, inviteDealers: false };

export const REVIEW_STAFF: readonly Rv[] = [
  {
    code: 'EMP-800', name: 'Review Admin', role: 'super_admin', department: ADMIN, designation: 'Admin', phone: '9000000800',
    on: PERMISSIONS, reportsTo: null,
    expect: { fn: [], pickup: true, approveDealers: true, inviteDealers: true, home: '/', door: '/owner/login' },
  },
  {
    code: 'EMP-801', name: 'Review Manager', role: 'manager', department: SALES, designation: 'Sales Manager', phone: '9000000801',
    on: ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_products', 'manage_team', 'manage_media'], reportsTo: null,
    expect: { fn: [], pickup: false, approveDealers: true, inviteDealers: true, home: '/', door: '/login' },
  },
  {
    code: 'EMP-802', name: 'Review Sales', role: 'sales_staff', department: SALES, designation: 'Sales Executive', phone: '9000000802',
    on: ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders'], reportsTo: 'EMP-801',
    expect: { fn: [], pickup: false, approveDealers: false, inviteDealers: true, home: '/', door: '/login' },
  },
  {
    code: 'EMP-803', name: 'Review Marketing', role: 'marketing_staff', department: SALES, designation: 'Digital Marketing', phone: '9000000803',
    on: ['view_catalogue', 'manage_media'], reportsTo: 'EMP-801',
    expect: { fn: [], pickup: false, ...NO_DEALERS, home: '/', door: '/login' },
  },
  {
    code: 'EMP-804', name: 'Review Dispatch', role: 'ops_staff', department: WAREHOUSE, designation: 'Dispatch Coordinator', phone: '9000000804',
    on: ['view_catalogue', 'ops_dispatch'], reportsTo: null,
    expect: { fn: ['Dispatch'], pickup: true, ...NO_DEALERS, home: '/ops', door: '/ops/login' },
  },
  {
    code: 'EMP-805', name: 'Review Receiver', role: 'ops_staff', department: WAREHOUSE, designation: 'Receiving Executive', phone: '9000000805',
    on: ['view_catalogue', 'ops_receiving'], reportsTo: null,
    expect: { fn: ['Receiving'], pickup: true, ...NO_DEALERS, home: '/ops', door: '/ops/login' },
  },
  {
    code: 'EMP-806', name: 'Review Warehouse', role: 'ops_staff', department: WAREHOUSE, designation: 'Warehouse Manager', phone: '9000000806',
    on: ['view_catalogue', 'ops_warehouse'], reportsTo: null,
    expect: { fn: ['Warehouse Manager'], pickup: true, ...NO_DEALERS, home: '/ops', door: '/ops/login' },
  },
  {
    code: 'EMP-807', name: 'Review Driver', role: 'ops_staff', department: WAREHOUSE, designation: 'Delivery Driver', phone: '9000000807',
    on: ['view_catalogue'], reportsTo: null,
    expect: { fn: ['Driver'], pickup: true, ...NO_DEALERS, home: '/pickup', door: '/ops/login' },
  },
  {
    code: 'EMP-808', name: 'Review Service', role: 'ops_staff', department: 'After-Sales Service', designation: 'Service Technician', phone: '9000000808',
    on: ['view_catalogue', 'ops_service'], reportsTo: null,
    expect: { fn: ['Service'], pickup: false, ...NO_DEALERS, home: '/ops', door: '/ops/login' },
  },
  {
    code: 'EMP-809', name: 'Review Accounts', role: 'ops_staff', department: ADMIN, designation: 'Accounts Executive', phone: '9000000809',
    on: ['view_catalogue', 'ops_accounts'], reportsTo: null,
    expect: { fn: ['Accounts'], pickup: false, ...NO_DEALERS, home: '/ops', door: '/ops/login' },
  },
  {
    code: 'EMP-810', name: 'Review Production', role: 'ops_staff', department: 'Production', designation: 'Production Coordinator', phone: '9000000810',
    on: ['view_catalogue'], reportsTo: null,
    expect: { fn: ['Production'], pickup: false, ...NO_DEALERS, home: '/ops', door: '/ops/login' },
  },
  {
    code: 'EMP-811', name: 'Review Support', role: 'ops_staff', department: ADMIN, designation: 'Operations Support', phone: '9000000811',
    on: ['view_catalogue'], reportsTo: null,
    expect: { fn: ['Support'], pickup: false, ...NO_DEALERS, home: '/ops', door: '/ops/login' },
  },
];

const CODES: readonly string[] = REVIEW_STAFF.map((q) => q.code);
const storedFlags = (q: Rv): PermissionSet => Object.fromEntries(PERMISSIONS.map((k) => [k, q.on.includes(k)])) as PermissionSet;
const keysOn = (p: PermissionSet) => PERMISSIONS.filter((k) => p[k]);
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const fnLabel = (q: Rv) => q.expect.fn.join('+') || (q.role === 'ops_staff' ? '-' : 'n/a');

// ---------------------------------------------------------------------------------------------------------------------
// 1. Offline verification (no network, no Cloud)
// ---------------------------------------------------------------------------------------------------------------------

export function verifyDefinitions(): { rows: string[][]; problems: string[] } {
  const problems: string[] = [];
  const rows: string[][] = [];
  const seen = new Set<string>();
  for (const q of REVIEW_STAFF) {
    const bad = (what: string) => problems.push(`${q.code} ${q.name}: ${what}`);
    if (seen.has(q.code)) bad('appears twice');
    seen.add(q.code);
    if (!/^EMP-8(0\d|1[01])$/.test(q.code)) bad('code is outside EMP-800 .. EMP-811');
    if (!q.name.startsWith(NAME_PREFIX)) bad(`name must start with "${NAME_PREFIX}"`);
    if ((q.role === 'super_admin') !== (q.code === ADMIN_CODE)) bad(`only ${ADMIN_CODE} may be (and must be) super_admin`);
    if (!/^[6-9]\d{9}$/.test(q.phone)) bad('phone is not a 10-digit Indian mobile');
    if (!STAFF_ID_SCAN_RE.test(q.code)) bad('STAFF_ID_SCAN_RE does not accept this code');
    if (parseEmployeeQr(q.code) !== q.code) bad('parseEmployeeQr does not read this code back');
    if (employeeEmail(q.code) !== `${q.code.toLowerCase()}@staff.indfurn.local`) bad('unexpected Auth email');
    if (q.reportsTo !== null && !CODES.includes(q.reportsTo)) bad(`reports to ${q.reportsTo}, which is not a review account`);
    if (q.role === 'ops_staff' && q.reportsTo !== null) bad('a Team account never reports to a manager');
    if (q.role === 'super_admin' && q.reportsTo !== null) bad('the owner account has no manager');
    if (q.role === 'ops_staff' && !q.on.every((k) => k === 'view_catalogue' || (OPS_DUTIES as readonly string[]).includes(k))) bad('a Team account may hold only view_catalogue and ops duties');

    const stored = storedFlags(q);
    const eff = effectivePermissions(q.role, q.department, stored);
    if (!sameList(keysOn(eff), PERMISSIONS.filter((k) => q.on.includes(k)))) bad(`effective flags are [${keysOn(eff).join(', ')}], the brief asks for [${q.on.join(', ')}]`);

    const fn = opsFunctions(q.role, q.department, stored);
    if (!sameList(fn, q.expect.fn)) bad(`opsFunctions = [${fn.join(', ')}], expected [${q.expect.fn.join(', ')}]`);
    const routed = { role: q.role, department: q.department, permissions: eff };
    const pickup = canHandleReturnPickup(routed);
    if (pickup !== q.expect.pickup) bad(`canHandleReturnPickup = ${pickup}, expected ${q.expect.pickup}`);
    const approve = canApproveDealers(routed);
    if (approve !== q.expect.approveDealers) bad(`canApproveDealers = ${approve}, expected ${q.expect.approveDealers}`);
    const invite = canInviteDealers(routed);
    if (invite !== q.expect.inviteDealers) bad(`canInviteDealers = ${invite}, expected ${q.expect.inviteDealers}`);
    const home = getHomeRouteForUser(routed);
    if (home !== q.expect.home) bad(`getHomeRouteForUser = ${home}, expected ${q.expect.home}`);

    let door: string;
    if (q.role === 'super_admin') {
      // The owner has its own unlisted door; the staff portal must refuse it.
      door = '/owner/login';
      if (!roleAllowedInPortal('owner', q.role)) bad('the owner portal does not admit this role');
      if (roleAllowedInPortal('staff', q.role) || roleAllowedInPortal('dealer', q.role)) bad('the staff or dealer portal admits the owner role');
    } else {
      door = staffDoorFor(q.role);
      if (!roleAllowedInPortal('staff', q.role)) bad('the staff portal does not admit this role');
      if (roleAllowedInPortal('owner', q.role) || roleAllowedInPortal('dealer', q.role)) bad('the owner or dealer portal admits this role');
    }
    if (door !== q.expect.door) bad(`door = ${door}, expected ${q.expect.door}`);

    rows.push([q.code, q.name, `${q.role} / ${fnLabel(q)}`, q.department, door, home, keysOn(eff).join(', ')]);
  }
  if (REVIEW_STAFF.length !== 12) problems.push(`expected 12 definitions, found ${REVIEW_STAFF.length}`);
  // The default password must pass the same rule the staff sign-in forms and password changes use.
  const pw = staffPasswordSchema.safeParse(DEFAULT_PASSWORD);
  if (!pw.success) problems.push(`default password ${DEFAULT_PASSWORD} is refused by the staff password rule: ${pw.error.issues[0]?.message}`);
  return { rows, problems };
}

// ---------------------------------------------------------------------------------------------------------------------
// 2. Cloud access
// ---------------------------------------------------------------------------------------------------------------------

type Db = SupabaseClient;
type Existing = { id: string; employee_code: string; full_name: string; role: string; is_active: boolean };

function connect(): { db: Db; host: string } {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local. Nothing was touched.');
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL in .env.local is not a URL. Nothing was touched.');
  }
  if (!host.endsWith('.supabase.co')) throw new Error(`.env.local points at ${host}, which is not a Supabase Cloud project (local and custom hosts are refused). Nothing was touched.`);
  return { db: createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }), host };
}

async function readProfiles(db: Db): Promise<Map<string, Existing>> {
  const { data, error } = await db.from('profiles').select('id, employee_code, full_name, role, is_active').in('employee_code', [...CODES]);
  if (error) throw new Error(`Reading profiles: ${error.message}`);
  return new Map((data as Existing[]).map((p) => [p.employee_code, p]));
}

/** Only the twelve review addresses are ever looked at. */
async function readAuthUsers(db: Db): Promise<Map<string, string>> {
  const wanted = new Map(CODES.map((c) => [employeeEmail(c), c]));
  const found = new Map<string, string>();
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(`Listing logins: ${error.message}`);
    for (const u of data.users) {
      const code = wanted.get((u.email ?? '').toLowerCase());
      if (code) found.set(code, u.id);
    }
    if (data.users.length < 1000) return found;
  }
}

/** Stops the run when a review code is held by anything that is not one of our Review accounts. */
function guardOwnership(existing: Map<string, Existing>): string[] {
  const problems: string[] = [];
  for (const [code, p] of existing) {
    if (DEALER_ROLES.includes(p.role)) problems.push(`${code} is held by a ${p.role} account (${p.full_name}).`);
    else if (p.role === 'super_admin' && code !== ADMIN_CODE) problems.push(`${code} is held by a super_admin account (${p.full_name}).`);
    else if (!p.full_name.startsWith(NAME_PREFIX)) problems.push(`${code} belongs to "${p.full_name}", not to a Review account.`);
  }
  return problems;
}

function table(header: string[], rows: string[][]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (r: string[]) => `  ${r.map((c, i) => (c ?? '').padEnd(widths[i])).join('  ')}`;
  return [line(header), line(widths.map((w) => '-'.repeat(w))), ...rows.map(line)].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------------
// 3. Create / update
// ---------------------------------------------------------------------------------------------------------------------

async function upsertAll(db: Db, existing: Map<string, Existing>, authUsers: Map<string, string>, password: string) {
  const ids = new Map<string, string>();
  const done: { code: string; action: 'created' | 'updated' }[] = [];

  async function upsert(q: Rv, managerId: string | null) {
    const profile = existing.get(q.code);
    const stored = storedFlags(q);
    const details = {
      full_name: q.name,
      phone: q.phone,
      designation: q.designation,
      department: q.department,
      organisation: 'Indfurn',
      doj: '2024-06-01',
      role: q.role,
      manager_id: managerId,
      approval_status: 'APPROVED',
      is_active: true,
      show_phone_on_card: false,
      must_change_password: false,
    };

    if (profile) {
      // Exactly the code and the Review name: re-checked in the filter, so a row that changed since the read is never touched.
      const base = db.from('profiles').update(details).eq('id', profile.id).eq('employee_code', q.code).like('full_name', `${NAME_PREFIX}%`);
      const first = await (q.code === ADMIN_CODE ? base.eq('role', 'super_admin') : base.not('role', 'in', `(${NEVER_ROLES.join(',')})`)).select('id');
      if (first.error) throw new Error(`${q.code}: ${first.error.message}`);
      if (!first.data?.length) throw new Error(`${q.code}: the profile changed while the script ran; nothing more was written for it.`);
      // Two writes on purpose (as in the roster import): a role change alone resets the flags to the role's defaults, the second sets ours.
      const second = await db.from('profiles').update({ permissions: stored }).eq('id', profile.id).eq('employee_code', q.code);
      if (second.error) throw new Error(`${q.code}: ${second.error.message}`);
      const auth = await db.auth.admin.updateUserById(profile.id, { password, email_confirm: true, ban_duration: 'none' });
      if (auth.error) throw new Error(`${q.code}: ${auth.error.message}`);
      ids.set(q.code, profile.id);
      done.push({ code: q.code, action: 'updated' });
      console.log(`  update  ${q.code}  ${q.name}`);
    } else {
      // A login left behind by an earlier failed run (no profile) is reused; otherwise a new one is created.
      let id = authUsers.get(q.code) ?? null;
      let createdHere = false;
      if (id) {
        const auth = await db.auth.admin.updateUserById(id, { password, email_confirm: true, ban_duration: 'none' });
        if (auth.error) throw new Error(`${q.code}: ${auth.error.message}`);
      } else {
        const created = await db.auth.admin.createUser({ email: employeeEmail(q.code), password, email_confirm: true, user_metadata: { employee_code: q.code } });
        if (created.error || !created.data.user) throw new Error(`${q.code}: ${created.error?.message ?? 'could not create the login'}`);
        id = created.data.user.id;
        createdHere = true;
      }
      const inserted = await db.from('profiles').insert({ id, employee_code: q.code, ...details, permissions: stored });
      if (inserted.error) {
        if (createdHere) await db.auth.admin.deleteUser(id); // only the login this run just made
        throw new Error(`${q.code}: ${inserted.error.message}`);
      }
      ids.set(q.code, id);
      done.push({ code: q.code, action: 'created' });
      console.log(`  create  ${q.code}  ${q.name}`);
    }
    const cleared = await db.rpc('auth_fail_clear', { p_key: signInKey(q.code) });
    if (cleared.error) console.log(`          warning: ${q.code} sign-in lockout not cleared (${cleared.error.message})`);
  }

  console.log('Pass 1: admin and manager');
  for (const q of REVIEW_STAFF.slice(0, 2)) await upsert(q, null);
  console.log('Pass 2: everyone else');
  for (const q of REVIEW_STAFF.slice(2)) {
    const managerId = q.reportsTo ? (ids.get(q.reportsTo) ?? null) : null;
    if (q.reportsTo && !managerId) throw new Error(`${q.code}: manager ${q.reportsTo} was not created.`);
    await upsert(q, managerId);
  }
  return { ids, done };
}

/** Reads every review profile back and checks what the database kept against what the app expects. */
async function readBack(db: Db, ids: Map<string, string>): Promise<string[]> {
  const problems: string[] = [];
  const { data, error } = await db
    .from('profiles')
    .select('id, employee_code, role, department, is_active, approval_status, manager_id, permissions, must_change_password')
    .in('employee_code', [...CODES]);
  if (error) return [`Reading back: ${error.message}`];
  const byCode = new Map((data as Record<string, unknown>[]).map((r) => [String(r.employee_code), r]));
  for (const q of REVIEW_STAFF) {
    const r = byCode.get(q.code);
    if (!r) { problems.push(`${q.code}: not found after writing`); continue; }
    const eff = effectivePermissions(String(r.role), String(r.department), r.permissions);
    if (!sameList(keysOn(eff), PERMISSIONS.filter((k) => q.on.includes(k)))) problems.push(`${q.code}: stored flags resolve to [${keysOn(eff).join(', ')}], expected [${q.on.join(', ')}]`);
    if (!sameList(opsFunctions(String(r.role), String(r.department), r.permissions), q.expect.fn)) problems.push(`${q.code}: opsFunctions differ from the expected ${q.expect.fn.join('+') || 'none'}`);
    if (r.role !== q.role) problems.push(`${q.code}: role is ${String(r.role)}, expected ${q.role}`);
    if (r.department !== q.department) problems.push(`${q.code}: department is ${String(r.department)}, expected ${q.department}`);
    if (r.is_active !== true || r.approval_status !== 'APPROVED') problems.push(`${q.code}: not active and approved`);
    if (r.must_change_password !== false) problems.push(`${q.code}: still forced to change the password`);
    const wantManager = q.reportsTo ? ids.get(q.reportsTo) ?? null : null;
    if ((r.manager_id ?? null) !== wantManager) problems.push(`${q.code}: manager_id is not ${q.reportsTo ?? 'empty'}`);
  }
  return problems;
}

// ---------------------------------------------------------------------------------------------------------------------
// 4. Removal
// ---------------------------------------------------------------------------------------------------------------------

/** Where a profile id can be referenced (same list and Postgres behaviour as scripts/manage-sevak-qa-staff.ts). */
const SIGN_IN_ONLY = new Set(['user_passkeys', 'webauthn_challenges', 'staff_devices', 'staff_device_settings', 'auth_device_sessions', 'push_subscriptions', 'user_notifications']);
const REFERENCES: readonly (readonly [string, string])[] = [
  ['customer_followups', 'assigned_to'], ['price_audit_logs', 'actor_id'], ['lookbook_shares', 'prepared_by'], ['complaint_inspections', 'inspector_id'],
  ['staff_requests', 'target_manager_id'], ['stock_checks', 'requested_by'], ['share_logs', 'dealer_user_id'], ['dealer_enquiries', 'sent_by'],
  ['dealer_complaints', 'raised_by'], ['dealer_invites', 'profile_id'], ['dealer_pricing', 'profile_id'], ['dealer_staff_photos', 'profile_id'],
  ['user_passkeys', 'user_id'], ['webauthn_challenges', 'user_id'], ['staff_devices', 'profile_id'], ['staff_device_settings', 'profile_id'],
  ['auth_device_sessions', 'profile_id'], ['push_subscriptions', 'profile_id'], ['user_notifications', 'profile_id'],
  ['profiles', 'assigned_salesman_id'], ['profiles', 'manager_id'], ['customers', 'assigned_salesman_id'], ['customers', 'created_by'],
  ['customer_visits', 'handled_by'], ['customer_visits', 'handed_over_from'], ['customer_followups', 'created_by'],
  ['orders_quotes', 'created_by'], ['orders_quotes', 'verified_by'], ['orders_quotes', 'delivered_by'], ['orders_quotes', 'discount_approval_requested_by'],
  ['orders_quotes', 'discount_approved_by'], ['order_payments', 'recorded_by'], ['order_payments', 'verified_by'], ['despatch_passes', 'issued_by'],
  ['despatch_passes', 'exited_by'], ['despatch_passes', 'sent_by'], ['gate_vehicle_logs', 'logged_by'], ['damage_claims', 'logged_by'],
  ['damage_claims', 'reviewed_by'], ['products', 'submitted_by'], ['product_update_requests', 'submitted_by'], ['product_update_requests', 'reviewed_by'],
  ['staff_requests', 'submitted_by'], ['staff_requests', 'reviewed_by'], ['stock_checks', 'responded_by'], ['staff_devices', 'created_by'],
  ['device_block_events', 'profile_id'], ['device_pairing_codes', 'created_by'], ['dealer_orgs', 'salesperson_id'], ['dealer_orgs', 'approved_by'],
  ['dealer_orgs', 'created_by'], ['dealer_invites', 'created_by'], ['dealer_invites', 'salesperson_id'], ['dealer_pricing', 'updated_by'],
  ['dealer_enquiries', 'recipient_id'], ['dealer_complaints', 'picked_up_by'], ['dealer_complaints', 'registered_by'], ['complaint_decisions', 'decided_by'],
  ['complaint_tasks', 'assignee'], ['complaint_tasks', 'done_by'], ['complaint_returns', 'recommended_by'], ['complaint_returns', 'confirmed_by'],
];

type Links = { table: string; column: string; count: number }[];

/** Rows (counted only) that name this profile. A table or column this project does not have counts as none. */
async function linksTo(db: Db, id: string, ignoreIds: readonly string[]): Promise<Links> {
  const out: Links = [];
  for (const [t, column] of REFERENCES) {
    const { count, error } = await db.from(t).select('*', { count: 'exact', head: true }).eq(column, id);
    if (error) {
      if (['42P01', 'PGRST205', '42703', 'PGRST204'].includes(error.code ?? '')) continue;
      throw new Error(`Reading ${t}.${column}: ${error.message}`);
    }
    let n = count ?? 0;
    // Another review account reporting to / assigned under this one goes away in the same run: not a blocker.
    if (n && t === 'profiles' && ignoreIds.length) {
      const { count: others } = await db.from('profiles').select('*', { count: 'exact', head: true }).eq(column, id).in('id', [...ignoreIds]);
      n -= others ?? 0;
    }
    if (n > 0) out.push({ table: t, column, count: n });
  }
  return out;
}

const blocking = (links: Links) => links.filter((l) => !SIGN_IN_ONLY.has(l.table));
const describe = (links: Links) => links.map((l) => `${l.table}.${l.column} x${l.count}`).join(', ');

async function removeAll(db: Db, execute: boolean, existing: Map<string, Existing>, authUsers: Map<string, string>) {
  const ownIds = [...existing.values()].map((p) => p.id);
  const removable: Existing[] = [];
  const kept: string[] = [];
  console.log(execute ? '\nChecking what each account is linked to' : '\nWhat each account is linked to');
  for (const q of [...REVIEW_STAFF].reverse()) {
    const p = existing.get(q.code);
    if (!p) {
      const orphan = authUsers.get(q.code);
      console.log(`  ${q.code}  ${orphan ? 'login only (no profile), will be removed' : 'not on Cloud, nothing to remove'}`);
      continue;
    }
    const links = await linksTo(db, p.id, ownIds);
    const hard = blocking(links);
    if (hard.length) {
      kept.push(q.code);
      console.log(`  ${q.code}  KEPT: still referenced by review work: ${describe(hard)}`);
    } else {
      removable.push(p);
      console.log(`  ${q.code}  can be removed${links.length ? ` (sign-in and notification rows go with it: ${describe(links)})` : ''}`);
    }
  }
  if (!execute) {
    console.log(`\nDry run: nothing was deleted. ${removable.length} account(s) would be removed${kept.length ? `, ${kept.length} kept (${kept.join(', ')})` : ''}.`);
    console.log('To delete, run the same command with --yes.');
    return;
  }

  let removed = 0;
  const failed: string[] = [];
  for (const q of [...REVIEW_STAFF].reverse()) {
    const p = removable.find((r) => r.employee_code === q.code);
    const orphan = !existing.has(q.code) ? authUsers.get(q.code) : undefined;
    const id = p?.id ?? orphan;
    if (!id) continue;
    // The profile row goes first, filtered by code, Review name and role, so it can never be anyone else's row.
    if (p) {
      const base = db.from('profiles').delete().eq('id', p.id).eq('employee_code', q.code).like('full_name', `${NAME_PREFIX}%`);
      const del = await (q.code === ADMIN_CODE ? base.eq('role', 'super_admin') : base.not('role', 'in', `(${NEVER_ROLES.join(',')})`));
      if (del.error) {
        failed.push(q.code);
        console.log(`  KEPT   ${q.code}: the database refused the delete (${del.error.message}). Login left in place.`);
        continue;
      }
    }
    const gone = await db.auth.admin.deleteUser(id);
    if (gone.error) {
      failed.push(q.code);
      console.log(`  FAILED ${q.code}: profile removed but the login could not be (${gone.error.message}). Run --remove --yes again.`);
      continue;
    }
    removed++;
    console.log(`  delete ${q.code}`);
  }
  const { data: left } = await db.from('profiles').select('employee_code').in('employee_code', [...CODES]);
  const stillThere = (left ?? []).map((r: { employee_code: string }) => r.employee_code);
  console.log(`\nDone: ${removed} removed${kept.length ? `, ${kept.length} kept because review work refers to them (${kept.join(', ')})` : ''}${failed.length ? `, ${failed.length} failed (${failed.join(', ')})` : ''}.`);
  if (stillThere.length) console.log(`Still on Cloud: ${stillThere.join(', ')}. Move or finish the linked test work, then run --remove --yes again.`);
  if (kept.length || failed.length) process.exitCode = 1;
}

// ---------------------------------------------------------------------------------------------------------------------
// 5. Main
// ---------------------------------------------------------------------------------------------------------------------

function parseArgs(argv: readonly string[]) {
  let yes = false;
  let remove = false;
  let password = DEFAULT_PASSWORD;
  let passwordGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') yes = true;
    else if (a === '--remove') remove = true;
    else if (a === '--dry-run') { /* the default */ }
    else if (a === '--password') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error('--password needs a value.');
      password = v;
      passwordGiven = true;
    } else throw new Error(`Unknown option "${a}". Usage: npx tsx scripts/manage-review-staff.ts [--yes] [--password <value>] | [--remove [--yes]]`);
  }
  if (remove && passwordGiven) throw new Error('--password only applies when creating.');
  const ok = staffPasswordSchema.safeParse(password);
  if (!ok.success) throw new Error(`--password: ${ok.error.issues[0]?.message ?? 'not accepted'} (8+ characters with a letter and a number).`);
  return { yes, remove, password: ok.data };
}

function whatsappBlock(origin: string, password: string): string {
  const lines = ['*INDFURN review logins*', `Password for all: ${password}`, '(Sign in with the Staff ID; each login opens at its own address.)', ''];
  for (const q of REVIEW_STAFF) lines.push(`${q.code} - ${q.name} (${q.designation})`, `  ${origin}${q.expect.door}`);
  lines.push('', 'The first sign-in on each device binds that device. Ask the owner to reset it if a login is refused on a second device.');
  return lines.join('\n');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  const verified = verifyDefinitions();
  if (verified.problems.length) {
    for (const p of verified.problems) console.error(`error: ${p}`);
    throw new Error(`${verified.problems.length} definition problem(s). Nothing was read or written.`);
  }
  console.log('Definitions: all 12 resolve to the expected permissions, Team function, pickup, dealer, Home and door rules.');

  const { db, host } = connect();
  console.log(`Project: ${host}`);
  console.log(`Mode:    ${opts.remove ? (opts.yes ? 'REMOVE (--remove --yes)' : 'remove, dry run') : opts.yes ? 'CREATE / UPDATE (--yes)' : 'dry run'}`);

  const existing = await readProfiles(db);
  const authUsers = await readAuthUsers(db);
  const foreign = guardOwnership(existing);
  if (foreign.length) {
    for (const f of foreign) console.error(`error: ${f}`);
    throw new Error('A review code is held by someone else. Nothing was changed.');
  }

  if (opts.remove) {
    await removeAll(db, opts.yes, existing, authUsers);
    return;
  }

  const header = ['Code', 'Name', 'Role / function', 'Department', 'Door', 'Home', 'Effective flags'];
  console.log(`\n${table([...header, 'Planned'], verified.rows.map((r) => [...r, existing.has(r[0]) ? 'UPDATE' : authUsers.has(r[0]) ? 'CREATE (reuse login)' : 'CREATE']))}`);
  console.log(`\nOn Cloud now: ${existing.size} of 12 profiles, ${authUsers.size} of 12 logins. Nothing outside EMP-800 .. EMP-811 is read for change or written.`);
  if (!opts.yes) {
    console.log('\nDry run: nothing was written. To create / update these accounts, run the same command with --yes.');
    return;
  }

  console.log('');
  const { ids, done } = await upsertAll(db, existing, authUsers, opts.password);
  const problems = await readBack(db, ids);
  console.log(`\nDone: ${done.filter((d) => d.action === 'created').length} created, ${done.filter((d) => d.action === 'updated').length} updated.`);
  if (problems.length) {
    for (const p of problems) console.error(`check failed: ${p}`);
    process.exitCode = 1;
  } else console.log('Read-back check: every account is active, approved, not forced to change its password, with the expected role, flags and Team function.');

  const origin = (process.env.NEXT_PUBLIC_APP_URL ?? '').replace(/\/+$/, '') || '<app address>';
  console.log('\nLogins (Staff ID + password; open the path on the app address):');
  console.log(table(['Code', 'Name', 'Role / function', 'Login URL', 'Password'], REVIEW_STAFF.map((q) => [q.code, q.name, `${q.role} / ${fnLabel(q)}`, `${origin}${q.expect.door}`, opts.password])));
  console.log('\n----- WhatsApp copy-paste -----');
  console.log(whatsappBlock(origin, opts.password));
  console.log('----- end -----');
  console.log('\nRemove them all later with: npx tsx scripts/manage-review-staff.ts --remove --yes');
}

if (process.argv[1] && /manage-review-staff\.[cm]?[jt]s$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(`\nError: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  });
}
