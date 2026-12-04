/**
 * `npm run dev`: starts Next.js (Turbopack) against the Supabase project in .env.local and prints the addresses and the
 * active staff IDs. No local database. The table is a convenience: if it cannot be read, the dev server runs regardless.
 * Passwords are stored hashed and cannot be read, so that column is only a reminder of the test defaults.
 * Extra arguments go to `next dev` (e.g. `npm run dev -- -p 3001`).
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parse } from 'dotenv';

const ROOT = path.resolve(__dirname, '..');
const extra = process.argv.slice(2);
const portFlag = extra.findIndex((a) => a === '-p' || a === '--port');
const port = portFlag >= 0 ? extra[portFlag + 1] : '3000';

// A leftover `next build` in .next makes `next dev` serve broken chunks. Dev never writes BUILD_ID.
const nextDir = path.join(ROOT, '.next');
if (fs.existsSync(path.join(nextDir, 'BUILD_ID'))) {
  console.log('Removing the production build from .next so the dev server starts clean...');
  fs.rmSync(nextDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

const nextBin = path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
const next = spawn(process.execPath, [nextBin, 'dev', '--turbopack', '-H', '0.0.0.0', '-p', '3000', ...extra], { cwd: ROOT, stdio: 'inherit' });
next.on('exit', (code) => process.exit(code ?? 0));
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => next.kill(signal));

/** Read, not loaded into process.env: Next reads .env.local itself and must keep reloading it. */
function readEnv(): Record<string, string> {
  try {
    return parse(fs.readFileSync(path.join(ROOT, '.env.local')));
  } catch {
    return {};
  }
}

/** The Wi-Fi IPv4 address, skipping virtual adapters (WSL, Hyper-V, VirtualBox, VPN). */
function lanIp(): string | null {
  const found = Object.entries(os.networkInterfaces()).flatMap(([name, list]) =>
    (list ?? []).filter((a) => a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')).map((a) => ({ name, address: a.address })),
  );
  const real = found.filter((a) => !/vethernet|virtual|vmware|wsl|docker|vpn|tailscale|loopback/i.test(a.name));
  return (real.find((a) => /wi-?fi|wlan|wireless/i.test(a.name)) ?? real[0] ?? found[0])?.address ?? null;
}

type Staff = { employee_code: string; full_name: string; role: string; department: string | null; designation: string | null; must_change_password: boolean };

const ROLE: Record<string, string> = {
  super_admin: 'Owner',
  manager: 'Manager',
  sales_staff: 'Sales',
  warehouse_staff: 'Warehouse',
  accounts_staff: 'Accounts',
  production_staff: 'Production',
  marketing_staff: 'Digital Marketing',
};

const GROUPS = ['Sales & Marketing', 'Warehouse & Logistics', 'Accounts & Admin', 'Production', 'Other'] as const;

function groupOf(s: Staff): (typeof GROUPS)[number] {
  const text = `${s.department ?? ''} ${s.role}`;
  if (/production/i.test(text)) return 'Production';
  if (/warehouse|logistic/i.test(text)) return 'Warehouse & Logistics';
  if (/account|admin(?!_)|finance|hr/i.test(`${s.department ?? ''}`) || s.role === 'accounts_staff') return 'Accounts & Admin';
  if (/sales|marketing/i.test(text)) return 'Sales & Marketing';
  return 'Other';
}

const cell = (text: string, width: number) => (text.length > width ? `${text.slice(0, width - 1)}…` : text.padEnd(width));

function row(s: Staff) {
  const password = s.must_change_password
    ? 'temporary (must change)'
    : s.role === 'super_admin'
      ? 'admin@123 (or custom)'
      : 'pass@123 (test import) or own';
  const title = s.role === 'super_admin' ? 'Owner' : [ROLE[s.role] ?? s.role, s.designation].filter(Boolean).join(' / ');
  return `  ${cell(s.employee_code, 10)} ${cell(s.full_name, 24)} ${cell(title, 34)} ${password}`;
}

async function printStaff(url: string, key: string) {
  const query = new URL('/rest/v1/profiles', url);
  query.search = new URLSearchParams({
    select: 'employee_code,full_name,role,department,designation,must_change_password',
    is_active: 'eq.true',
    approval_status: 'eq.APPROVED',
    role: `in.(${Object.keys(ROLE).join(',')})`,
    order: 'role,department,employee_code',
  }).toString();
  // The newer sb_secret_ keys are not JWTs and go in `apikey` only.
  const headers: Record<string, string> = key.startsWith('sb_') ? { apikey: key } : { apikey: key, Authorization: `Bearer ${key}` };
  const res = await fetch(query, { headers, signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const staff = (await res.json()) as Staff[];

  const lines = ['', 'Passwords below are reminders only: real passwords are hashed and cannot be read.', '', 'Owner Portal (/owner/login)'];
  lines.push(...staff.filter((s) => s.role === 'super_admin').map(row), '', 'Staff Portal (/login)');
  const others = staff.filter((s) => s.role !== 'super_admin');
  for (const group of GROUPS) {
    const members = others.filter((s) => groupOf(s) === group);
    if (members.length) lines.push(` ${group}`, ...members.map(row));
  }
  console.log(`${lines.join('\n')}\n`);
}

function banner() {
  const env = readEnv();
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const ip = lanIp();
  let host = 'not set (see .env.example)';
  try {
    if (url) host = new URL(url).host;
  } catch {
    host = 'NEXT_PUBLIC_SUPABASE_URL is not a URL';
  }
  console.log(
    [
      '',
      `Local:   http://localhost:${port}`,
      `Phone:   ${ip ? `http://${ip}:${port}/login` : 'no network address found'}`,
      `QR Base: ${env.NEXT_PUBLIC_APP_URL ?? `http://localhost:${port}`}`,
      `DB:      ${host}`,
    ].join('\n'),
  );
  const key = env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return console.log('Staff list skipped: Supabase URL or service role key missing in .env.local.\n');
  printStaff(url, key).catch((e: unknown) => console.log(`Staff list unavailable (${e instanceof Error ? e.message : 'error'}). The dev server is not affected.\n`));
}

banner();
