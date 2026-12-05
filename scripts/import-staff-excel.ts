/**
 * npm run import:staff [-- --file <path>] [-- --dry-run] [-- --password <temp>] [-- --yes]
 *
 * Imports the real staff roster (default `staff-data/Staff List (1).xlsx`) into profiles + Auth, idempotently:
 *   pass 1  the four department managers (their UUIDs are needed first)
 *   pass 2  everyone else, with manager_id pointing at their department manager
 * Re-running updates names, roles, flags and reporting lines but never touches an existing person's password.
 * New people get a one-time temporary password, written to `.local-supabase/staff-initial-passwords.csv` (git-ignored), and
 * must change it at first sign-in. Against the LOCAL Supabase (dev:local) everyone new gets the shared dev password pass@123
 * instead (or --password <value>) and no forced change, so testers can sign in straight away.
 * Works against whatever Supabase .env.local points at (`npm run dev:local` writes it). It needs the service role key,
 * so a non-local Supabase asks for --yes. The spreadsheet holds real employee data: keep it in `staff-data/` (git-ignored).
 */
import fs from 'node:fs';
import path from 'node:path';
import { randomInt } from 'node:crypto';
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { employeeEmail } from '../src/lib/auth/employee';
import { DEPARTMENTS, PERMISSIONS, SECURITY_DEPARTMENT, defaultPermissions, effectivePermissions, sameDepartment, type Permission, type PermissionSet } from '../src/lib/auth/permissions';
import { BLOOD_GROUPS, normalizeBloodGroup, normalizePhone, password as staffPasswordSchema } from '../src/lib/validation/employee';
import { DEV_STAFF_PASSWORD } from './local-supabase/config';

// ---------------------------------------------------------------------------------------------------------------------
// Parsing and normalising (pure: no network, exported for `npm run local:smoke`)
// ---------------------------------------------------------------------------------------------------------------------

export type StaffRow = {
  sl: number | null;
  employee_code: string;
  full_name: string;
  designation: string;
  organisation: string;
  department: string;
  doj: string | null;
  blood_group: string | null;
  phone: string | null;
  emergency_phone: string | null;
};

export type ParseResult = { rows: StaffRow[]; warnings: string[]; errors: string[] };

const STAFF_ID_RE = /^(IN|VN)\d{4}$/;
const MOBILE_RE = /^[6-9]\d{9}$/;

/** Excel hands phone numbers over as text ("+91 799 414 6444"), integers, or floats ("7.994146444E9"). Returns 10 digits or null. */
export function normalizePhoneCell(cell: unknown): string | null {
  if (cell === null || cell === undefined) return null;
  let text: string;
  if (typeof cell === 'number') {
    if (!Number.isFinite(cell)) return null;
    text = cell.toFixed(0); // never "7.994146444e+9"
  } else {
    text = String(cell).trim();
    if (!text) return null;
    if (/^[0-9.]+e[+-]?\d+$/i.test(text.replace(/\s/g, ''))) text = Number(text.replace(/\s/g, '')).toFixed(0);
    else if (/^\d+\.0+$/.test(text)) text = text.replace(/\.0+$/, '');
  }
  const digits = normalizePhone(text);
  return MOBILE_RE.test(digits) ? digits : null;
}

/** Excel serial number, ISO date, or dd/mm/yyyy -> YYYY-MM-DD (null when empty or unreadable). */
export function normalizeDateCell(cell: unknown): string | null {
  if (cell === null || cell === undefined || cell === '') return null;
  if (cell instanceof Date) return Number.isNaN(cell.getTime()) ? null : cell.toISOString().slice(0, 10);
  if (typeof cell === 'number') {
    if (cell < 1 || cell > 80000) return null;
    return new Date(Math.round((cell - 25569) * 86400 * 1000)).toISOString().slice(0, 10);
  }
  const t = String(cell).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(t)) return Number.isNaN(Date.parse(t)) ? null : t;
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
  if (m) {
    const iso = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    return Number.isNaN(Date.parse(iso)) ? null : iso;
  }
  return null;
}

const text = (v: unknown) => (v === null || v === undefined ? '' : String(v).replace(/\s+/g, ' ').trim());

const HEADERS = {
  sl: ['sl no.', 'sl no', 'sl'],
  name: ['staff name', 'name'],
  id: ['staff id', 'employee id', 'id'],
  designation: ['designation'],
  organisation: ['organisation', 'organization'],
  department: ['department'],
  doj: ['doj', 'date of joining'],
  blood: ['blood group'],
  phone: ['phone no', 'phone', 'mobile'],
  em: ['em no', 'emergency no', 'emergency number'],
} as const;

/** Reads the first sheet that has a "Staff ID" column. Bad rows are reported, never silently dropped. */
export function parseStaffWorkbook(wb: XLSX.WorkBook): ParseResult {
  const out: ParseResult = { rows: [], warnings: [], errors: [] };
  const sheetName = wb.SheetNames.find((n) => {
    const first = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null })[0] ?? [];
    return first.some((h) => HEADERS.id.includes(text(h).toLowerCase() as never));
  });
  if (!sheetName) {
    out.errors.push('No sheet has a "Staff ID" column.');
    return out;
  }
  const grid = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[sheetName], { header: 1, raw: true, defval: null });
  const header = grid[0].map((h) => text(h).toLowerCase());
  const col = (names: readonly string[]) => header.findIndex((h) => names.includes(h));
  const idx = Object.fromEntries(Object.entries(HEADERS).map(([k, names]) => [k, col(names)])) as Record<keyof typeof HEADERS, number>;
  for (const required of ['name', 'id', 'department'] as const) {
    if (idx[required] < 0) out.errors.push(`Missing column: ${HEADERS[required][0]}`);
  }
  if (out.errors.length) return out;

  const seen = new Set<string>();
  const phoneOwners = new Map<string, string[]>();
  grid.slice(1).forEach((cells, i) => {
    const at = (k: keyof typeof HEADERS) => (idx[k] >= 0 ? cells[idx[k]] : null);
    const sheetRow = i + 2;
    const code = text(at('id')).toUpperCase();
    if (!code && !text(at('name'))) return; // blank row
    if (!STAFF_ID_RE.test(code)) {
      out.errors.push(`Row ${sheetRow}: Staff ID "${code || '(empty)'}" is not INxxxx or VNxxxx.`);
      return;
    }
    if (seen.has(code)) {
      out.errors.push(`Row ${sheetRow}: ${code} appears twice.`);
      return;
    }
    seen.add(code);
    const name = text(at('name'));
    if (name.length < 2) {
      out.errors.push(`Row ${sheetRow} (${code}): name is missing.`);
      return;
    }

    const rawBlood = text(at('blood'));
    let blood: string | null = null;
    if (rawBlood) {
      const nb = normalizeBloodGroup(rawBlood);
      if ((BLOOD_GROUPS as readonly string[]).includes(nb)) blood = nb;
      else out.warnings.push(`${code}: blood group "${rawBlood}" not recognised, left empty.`);
    }
    const phone = normalizePhoneCell(at('phone'));
    if (text(at('phone')) && !phone && at('phone') !== null) out.warnings.push(`${code}: phone not a 10-digit mobile, left empty.`);
    const em = normalizePhoneCell(at('em'));
    if (at('em') !== null && text(at('em')) && !em) out.warnings.push(`${code}: emergency number not a 10-digit mobile, left empty.`);
    const doj = normalizeDateCell(at('doj'));
    if (at('doj') !== null && text(at('doj')) && !doj) out.warnings.push(`${code}: date of joining not readable, left empty.`);
    if (phone) phoneOwners.set(phone, [...(phoneOwners.get(phone) ?? []), code]);

    const slRaw = at('sl');
    out.rows.push({
      sl: typeof slRaw === 'number' ? slRaw : null,
      employee_code: code,
      full_name: name,
      designation: text(at('designation')),
      organisation: text(at('organisation')) || 'Indfurn',
      department: text(at('department')),
      doj,
      blood_group: blood,
      phone,
      emergency_phone: em,
    });
  });
  for (const [, owners] of phoneOwners) if (owners.length > 1) out.warnings.push(`Shared phone number (allowed): ${owners.join(', ')}.`);
  return out;
}

export function parseStaffFile(file: string): ParseResult {
  return parseStaffWorkbook(XLSX.read(fs.readFileSync(file), { type: 'buffer', cellDates: false }));
}

// ---------------------------------------------------------------------------------------------------------------------
// Who becomes what
// ---------------------------------------------------------------------------------------------------------------------

type DeptRule = {
  department: (typeof DEPARTMENTS)[number];
  manager: string;
  /** Flags the manager is meant to have (true list). The database clamps anything a ceiling forbids. */
  managerFlags: readonly Permission[];
  teamRole: 'sales_staff' | 'warehouse_staff' | 'production_staff' | 'accounts_staff';
  /** When set, only these IDs are active office staff; everyone else in the department is imported switched off. */
  activeTeam?: readonly string[];
  /** Whole team starts switched off (production). */
  teamInactive?: boolean;
};

export const DEPT_RULES: readonly DeptRule[] = [
  {
    department: 'Sales & Marketing',
    manager: 'VN1004',
    // The Sales Manager adds products and sets prices, and hands photo / banner work to marketing.
    managerFlags: ['manage_team', 'view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'verify_stock', 'log_claims', 'manage_products', 'manage_media'],
    teamRole: 'sales_staff',
    activeTeam: ['IN1027', 'IN1022', 'IN1008', 'IN1029', 'IN1007', 'VN1013', 'IN1031', 'VN1011', 'IN1025'],
  },
  {
    // The Warehouse department ceiling removes prices, customers and orders from everyone here, including verify_stock (it needs MRP).
    department: 'Warehouse & Logistics',
    manager: 'IN1026',
    managerFlags: ['manage_team', 'view_catalogue', 'verify_stock', 'log_claims'],
    teamRole: 'warehouse_staff',
  },
  {
    department: 'Production',
    manager: 'IN1002',
    managerFlags: ['manage_team', 'view_catalogue', 'log_claims'],
    teamRole: 'production_staff',
    teamInactive: true,
  },
  {
    department: 'Accounts & Admin',
    manager: 'IN1037',
    managerFlags: ['manage_team', 'view_catalogue', 'view_mrp', 'view_dp', 'verify_stock'],
    teamRole: 'accounts_staff',
    activeTeam: ['IN1016', 'VN1008', 'VN1005', 'VN1002'],
  },
];

/** Gate guards, whatever department the sheet lists them under. Anyone the sheet puts in "Security" counts too. */
export const SECURITY_IDS: readonly string[] = ['IN1039', 'IN1040'];

export type PlannedPerson = {
  row: StaffRow;
  role: 'manager' | 'security_staff' | DeptRule['teamRole'];
  isManager: boolean;
  managerCode: string | null;
  active: boolean;
  /** Requested flags (all nine keys). `effective` is what Postgres will keep. */
  flags: PermissionSet;
  effective: PermissionSet;
  clamped: Permission[];
};

const flagSet = (on: readonly Permission[]): PermissionSet => Object.fromEntries(PERMISSIONS.map((k) => [k, on.includes(k)])) as PermissionSet;

export type Plan = { people: PlannedPerson[]; warnings: string[]; errors: string[] };

export function planStaff(rows: readonly StaffRow[]): Plan {
  const plan: Plan = { people: [], warnings: [], errors: [] };
  const byCode = new Map(rows.map((r) => [r.employee_code, r]));
  for (const rule of DEPT_RULES) {
    if (!byCode.has(rule.manager)) plan.errors.push(`${rule.department}: manager ${rule.manager} is not in the sheet.`);
  }
  for (const row of rows) {
    if (SECURITY_IDS.includes(row.employee_code) || sameDepartment(row.department, SECURITY_DEPARTMENT)) {
      // Gate portal only, reporting to the owner. New accounts start switched off; the owner turns them on in the console.
      const flags = defaultPermissions('security_staff');
      plan.people.push({ row: { ...row, department: SECURITY_DEPARTMENT }, role: 'security_staff', isManager: false, managerCode: null, active: false, flags, effective: effectivePermissions('security_staff', SECURITY_DEPARTMENT, flags), clamped: [] });
      continue;
    }
    const rule = DEPT_RULES.find((r) => sameDepartment(r.department, row.department));
    if (!rule) {
      plan.errors.push(`${row.employee_code}: department "${row.department}" is not one of ${DEPARTMENTS.join(', ')}.`);
      continue;
    }
    const isManager = row.employee_code === rule.manager;
    const role = isManager ? 'manager' : rule.teamRole;
    let active = true;
    let requested: PermissionSet;
    if (isManager) {
      requested = flagSet(rule.managerFlags);
    } else if (rule.teamInactive) {
      active = false;
      requested = defaultPermissions(role);
    } else if (rule.activeTeam && !rule.activeTeam.includes(row.employee_code)) {
      // Cook, housekeeping: no app features at all, and switched off until someone decides otherwise.
      active = false;
      requested = flagSet([]);
    } else {
      requested = defaultPermissions(role);
    }
    const effective = effectivePermissions(role, row.department, requested);
    const clamped = PERMISSIONS.filter((k) => requested[k] && !effective[k]);
    plan.people.push({ row, role, isManager, managerCode: isManager ? null : rule.manager, active, flags: requested, effective, clamped });
  }
  return plan;
}

// ---------------------------------------------------------------------------------------------------------------------
// Running it
// ---------------------------------------------------------------------------------------------------------------------

const BAN_FOREVER = '876000h';

/** 10 characters, at least one letter and one digit, no look-alikes. Shown once in the CSV, to be changed by the owner/manager. */
export function tempPassword(): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ';
  const digits = '23456789';
  const pick = (set: string) => set[randomInt(set.length)];
  const chars = Array.from({ length: 10 }, () => pick(letters + digits));
  chars[0] = pick(letters);
  chars[1 + randomInt(9)] = pick(digits);
  return chars.join('');
}

function csvCell(v: unknown): string {
  const s = String(v ?? '');
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

type Row = Record<string, string>;
function readCsv(file: string): Row[] {
  if (!fs.existsSync(file)) return [];
  const [head, ...lines] = fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean);
  const cols = head.split(',');
  return lines.map((l) => {
    const cells = l.match(/("([^"]|"")*"|[^,]*)(,|$)/g)?.map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"')) ?? [];
    return Object.fromEntries(cols.map((c, i) => [c, cells[i] ?? '']));
  });
}

export type ImportOutcome = { created: string[]; updated: string[]; skipped: string[]; credentials: { code: string; name: string; role: string; department: string; active: boolean; password: string }[] };

export async function runImport(opts: {
  people: readonly PlannedPerson[];
  supabaseUrl: string;
  serviceKey: string;
  fixedPassword?: string;
  /** Default true: new people change their password at first sign-in. Only a local dev import turns it off. */
  mustChangePassword?: boolean;
  log: (m: string) => void;
}): Promise<ImportOutcome> {
  const db = createClient(opts.supabaseUrl, opts.serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  const out: ImportOutcome = { created: [], updated: [], skipped: [], credentials: [] };
  const ids = new Map<string, string>(); // employee_code -> profile id

  const details = (p: PlannedPerson, managerId: string | null) => ({
    full_name: p.row.full_name,
    phone: p.row.phone,
    designation: p.row.designation || null,
    department: p.row.department,
    organisation: p.row.organisation,
    doj: p.row.doj,
    blood_group: p.row.blood_group,
    emergency_phone: p.row.emergency_phone,
    role: p.role,
    manager_id: managerId,
    approval_status: 'APPROVED',
    is_active: p.active,
  });

  async function upsertPerson(p: PlannedPerson, managerId: string | null) {
    const code = p.row.employee_code;
    const { data: existing, error: readError } = await db.from('profiles').select('id, role').eq('employee_code', code).maybeSingle();
    if (readError) throw new Error(`${code}: ${readError.message}`);

    if (existing) {
      if (existing.role === 'super_admin') {
        out.skipped.push(code);
        opts.log(`  skip    ${code}: this is the owner account, left alone`);
        ids.set(code, existing.id);
        return;
      }
      // Gate accounts: contact details come from the sheet, but whether they may sign in is the owner's switch, so an
      // import never turns one on or off. Someone made Security in the console stays Security, whatever the sheet says.
      if (existing.role === 'security_staff' || p.role === 'security_staff') {
        const sheet = details(p, null);
        const contact = { ...sheet, is_active: undefined, role: undefined, department: undefined, manager_id: undefined }; // undefined is not sent
        const change = existing.role === 'security_staff' ? contact : { ...contact, role: sheet.role, department: sheet.department, manager_id: null };
        // A role change makes the trigger reset the flags to the gate-only default.
        const kept = await db.from('profiles').update(change).eq('id', existing.id);
        if (kept.error) throw new Error(`${code}: ${kept.error.message}`);
        ids.set(code, existing.id);
        out.updated.push(code);
        opts.log(`  update  ${code}  security_staff (active setting kept)`);
        return;
      }
      // Someone the owner or manager moved to Digital Marketing stays there: the sheet has no column for it, and putting
      // them back into the department's team role would hand them dealer price again.
      if (existing.role === 'marketing_staff' && !p.isManager) {
        const rest = { ...details(p, managerId), role: undefined }; // undefined is not sent
        const kept = await db.from('profiles').update(rest).eq('id', existing.id);
        if (kept.error) throw new Error(`${code}: ${kept.error.message}`);
        const ban = await db.auth.admin.updateUserById(existing.id, { ban_duration: p.active ? 'none' : BAN_FOREVER });
        if (ban.error) throw new Error(`${code}: ${ban.error.message}`);
        ids.set(code, existing.id);
        out.updated.push(code);
        opts.log(`  update  ${code}  marketing_staff (role and features kept)${p.active ? '' : ' (inactive)'}`);
        return;
      }
      // Two writes on purpose: a role change alone makes the trigger reset the flags to the new role's defaults, the second write then sets ours.
      const first = await db.from('profiles').update(details(p, managerId)).eq('id', existing.id);
      if (first.error) throw new Error(`${code}: ${first.error.message}`);
      const second = await db.from('profiles').update({ permissions: p.flags }).eq('id', existing.id);
      if (second.error) throw new Error(`${code}: ${second.error.message}`);
      const ban = await db.auth.admin.updateUserById(existing.id, { ban_duration: p.active ? 'none' : BAN_FOREVER });
      if (ban.error) throw new Error(`${code}: ${ban.error.message}`);
      ids.set(code, existing.id);
      out.updated.push(code);
      opts.log(`  update  ${code}  ${p.role}${p.active ? '' : ' (inactive)'}`);
      return;
    }

    const password = opts.fixedPassword ?? tempPassword();
    const created = await db.auth.admin.createUser({ email: employeeEmail(code), password, email_confirm: true, user_metadata: { employee_code: code } });
    if (created.error || !created.data.user) throw new Error(`${code}: ${created.error?.message ?? 'could not create the login'}`);
    const id = created.data.user.id;
    const inserted = await db.from('profiles').insert({ id, employee_code: code, ...details(p, managerId), permissions: p.flags, must_change_password: opts.mustChangePassword ?? true });
    if (inserted.error) {
      await db.auth.admin.deleteUser(id);
      throw new Error(`${code}: ${inserted.error.message}`);
    }
    if (!p.active) {
      const ban = await db.auth.admin.updateUserById(id, { ban_duration: BAN_FOREVER });
      if (ban.error) throw new Error(`${code}: ${ban.error.message}`);
    }
    ids.set(code, id);
    out.created.push(code);
    out.credentials.push({ code, name: p.row.full_name, role: p.role, department: p.row.department, active: p.active, password });
    opts.log(`  create  ${code}  ${p.role}${p.active ? '' : ' (inactive)'}`);
  }

  opts.log('Pass 1: managers');
  for (const p of opts.people.filter((x) => x.isManager)) await upsertPerson(p, null);
  opts.log('Pass 2: team members');
  for (const p of opts.people.filter((x) => !x.isManager)) {
    const managerId = p.managerCode ? (ids.get(p.managerCode) ?? null) : null;
    if (p.managerCode && !managerId) throw new Error(`${p.row.employee_code}: manager ${p.managerCode} was not created.`);
    await upsertPerson(p, managerId);
  }
  return out;
}

function writeCredentials(file: string, fresh: ImportOutcome['credentials']) {
  const cols = ['employee_code', 'full_name', 'role', 'department', 'active', 'temp_password', 'created_at'];
  const kept = readCsv(file).filter((r) => !fresh.some((f) => f.code === r.employee_code));
  const now = new Date().toISOString();
  const lines = [
    cols.join(','),
    ...kept.map((r) => cols.map((c) => csvCell(r[c])).join(',')),
    ...fresh.map((f) => [f.code, f.name, f.role, f.department, f.active, f.password, now].map(csvCell).join(',')),
  ];
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${lines.join('\n')}\n`, { mode: 0o600 });
}

async function main() {
  config({ path: '.env.local' });
  const args = process.argv.slice(2);
  const arg = (name: string) => {
    const i = args.indexOf(name);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const dryRun = args.includes('--dry-run');
  const file = path.resolve(arg('--file') ?? path.join('staff-data', 'Staff List (1).xlsx'));
  if (!fs.existsSync(file)) throw new Error(`Cannot find ${file}. Put the roster in staff-data/ (git-ignored) or pass --file <path>.`);

  const parsed = parseStaffFile(file);
  const plan = planStaff(parsed.rows);
  const errors = [...parsed.errors, ...plan.errors];
  for (const w of [...parsed.warnings, ...plan.warnings]) console.log(`warning: ${w}`);
  for (const p of plan.people) {
    if (p.clamped.length) console.log(`note: ${p.row.employee_code} asked for ${p.clamped.join(', ')}, which the ${p.row.department} ceiling removes (stored off).`);
  }
  if (errors.length) {
    for (const e of errors) console.error(`error: ${e}`);
    throw new Error(`${errors.length} problem(s) in the sheet; nothing was imported.`);
  }

  const byRole = new Map<string, number>();
  for (const p of plan.people) byRole.set(`${p.row.department} / ${p.role}${p.active ? '' : ' (inactive)'}`, (byRole.get(`${p.row.department} / ${p.role}${p.active ? '' : ' (inactive)'}`) ?? 0) + 1);
  console.log(`\n${plan.people.length} people in ${path.basename(file)}:`);
  for (const [k, n] of [...byRole].sort()) console.log(`  ${String(n).padStart(2)}  ${k}`);
  if (dryRun) {
    console.log('\nDry run: nothing written.');
    for (const p of plan.people) {
      console.log(`${p.row.employee_code.padEnd(7)} ${p.role.padEnd(16)} ${p.active ? 'active  ' : 'inactive'} reports to ${(p.managerCode ?? 'owner').padEnd(7)} flags: ${PERMISSIONS.filter((k) => p.effective[k]).join(', ') || 'none'}`);
    }
    return;
  }

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in .env.local (npm run dev:local writes it).');
  const local = /^https?:\/\/(127\.0\.0\.1|localhost)[:/]/.test(url);
  if (!local && !args.includes('--yes')) throw new Error(`${url} is not a local Supabase. Re-run with --yes to import there.`);

  // Local: one shared dev password, no forced change. Anywhere else: random one-time passwords (or --password) that must be changed.
  const given = arg('--password');
  if (given !== undefined) {
    const ok = staffPasswordSchema.safeParse(given);
    if (!ok.success) throw new Error(`--password: ${ok.error.issues[0]?.message ?? 'not accepted'} (8+ characters with a letter and a number, e.g. ${DEV_STAFF_PASSWORD}).`);
  }
  const fixedPassword = given ?? (local ? DEV_STAFF_PASSWORD : undefined);
  console.log(`\nImporting into ${url}`);
  console.log(
    local
      ? `New people (local dev) get the password ${fixedPassword}, with no forced change at first sign-in.`
      : fixedPassword
        ? 'New people get the --password value and must change it at first sign-in.'
        : 'New people get a random one-time password each and must change it at first sign-in.',
  );
  const result = await runImport({ people: plan.people, supabaseUrl: url, serviceKey: key, fixedPassword, mustChangePassword: !local, log: (m) => console.log(m) });
  const csv = path.resolve('.local-supabase', 'staff-initial-passwords.csv');
  if (result.credentials.length) writeCredentials(csv, result.credentials);
  console.log(`\nDone: ${result.created.length} created, ${result.updated.length} updated${result.skipped.length ? `, ${result.skipped.length} skipped` : ''}.`);
  if (result.credentials.length && local) console.log(`The ${result.credentials.length} new people sign in on /login with their Staff ID and ${fixedPassword} (list: ${csv}).`);
  else if (result.credentials.length) console.log(`One-time passwords for the ${result.credentials.length} new people: ${csv}\nHand each person theirs in person and ask them to change it.`);
  else console.log('Nobody new, so no passwords were generated. Existing passwords are untouched.');
}

if (process.argv[1] && /import-staff-excel\.[cm]?[jt]s$/.test(process.argv[1])) {
  main().catch((e) => {
    console.error(`\nError: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  });
}
