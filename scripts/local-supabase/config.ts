/**
 * Shared configuration for the zero-Docker local Supabase stand-in.
 * Everything here is LOCAL DEV ONLY: the JWT secret and keys are fixed on purpose so that
 * sessions survive restarts and `npm run local:reset`. Never reuse them anywhere real.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import path from 'node:path';

export const ROOT = process.cwd();
export const DATA_DIR = path.join(ROOT, '.local-supabase');
export const PGDATA_DIR = path.join(DATA_DIR, 'pgdata');
export const STORAGE_DIR = path.join(DATA_DIR, 'storage');
export const STATE_FILE = path.join(DATA_DIR, 'state.json');
export const LOG_FILE = path.join(DATA_DIR, 'server.log');
export const PRODUCTS_DIR = path.join(ROOT, 'products');
export const IMPORT_CACHE_DIR = path.join(DATA_DIR, 'import-cache');
export const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
export const SEED_FILE = path.join(ROOT, 'supabase', 'seed.sql');
export const SQL_DIR = path.join(ROOT, 'scripts', 'local-supabase', 'sql');

export const HOST = '127.0.0.1';
export const PORT = Number(process.env.LOCAL_SUPABASE_PORT ?? 54321);
export const API_URL = `http://${HOST}:${PORT}`;

export const JWT_SECRET = 'indfurn-local-dev-only-jwt-secret-do-not-use-anywhere-real';
export const ACCESS_TOKEN_TTL_S = 60 * 60;
export const REFRESH_TOKEN_TTL_S = 60 * 60 * 24 * 14;

const b64 = (v: Buffer | string) => Buffer.from(v).toString('base64url');

export type Claims = Record<string, unknown> & { sub?: string; role?: string; exp?: number };

export function signJwt(payload: Claims, expiresInS?: number): string {
  const now = Math.floor(Date.now() / 1000);
  const body: Claims = { iat: now, ...payload };
  if (expiresInS !== undefined) body.exp = now + expiresInS;
  const head = b64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const data = `${head}.${b64(JSON.stringify(body))}`;
  const sig = createHmac('sha256', JWT_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

export type JwtResult = { ok: true; claims: Claims } | { ok: false; reason: 'malformed' | 'signature' | 'expired' };

export function verifyJwt(token: string): JwtResult {
  const parts = token.split('.');
  if (parts.length !== 3) return { ok: false, reason: 'malformed' };
  const [head, body, sig] = parts;
  const expected = createHmac('sha256', JWT_SECRET).update(`${head}.${body}`).digest();
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return { ok: false, reason: 'signature' };
  try {
    const claims = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as Claims;
    if (typeof claims.exp === 'number' && claims.exp < Math.floor(Date.now() / 1000)) return { ok: false, reason: 'expired' };
    return { ok: true, claims };
  } catch {
    return { ok: false, reason: 'malformed' };
  }
}

// Fixed iat/exp so the keys are identical on every run (stable .env.local, no Next.js restarts).
const FAR_FUTURE = 4_102_444_800; // 2100-01-01
export const ANON_KEY = signJwt({ iss: 'supabase-local', role: 'anon', iat: 1_700_000_000, exp: FAR_FUTURE });
export const SERVICE_ROLE_KEY = signJwt({ iss: 'supabase-local', role: 'service_role', iat: 1_700_000_000, exp: FAR_FUTURE });

/** Fixed ids so browser sessions stay valid across `local:reset`. */
export type DevUser = {
  id: string;
  code: string;
  name: string;
  designation: string;
  department: string;
  role: 'super_admin' | 'sales_staff' | 'warehouse_staff';
  password: string;
  label: string;
  /** Optional company ID card details (migration 004). */
  organisation?: string;
  doj?: string;
  blood_group?: string;
  phone?: string;
  emergency_phone?: string;
};

export const DEV_USERS: readonly DevUser[] = [
  { id: '00000000-0000-4000-8000-000000000001', code: 'EMP-001', name: 'Local Admin', designation: 'Managing Director', department: 'Management', role: 'super_admin', password: 'Admin@12345', label: 'Super Admin' },
  { id: '00000000-0000-4000-8000-000000000002', code: 'EMP-002', name: 'Local Sales', designation: 'Sales Executive', department: 'Sales', role: 'sales_staff', password: 'Sales@12345', label: 'Sales Staff' },
  { id: '00000000-0000-4000-8000-000000000003', code: 'EMP-003', name: 'Local Warehouse', designation: 'Warehouse Executive', department: 'Warehouse', role: 'warehouse_staff', password: 'Store@12345', label: 'Warehouse Staff' },
  {
    id: '00000000-0000-4000-8000-000000000004',
    code: 'IN1026',
    name: 'Thouheed Sha',
    designation: 'Manager - Warehouse & Logistics',
    department: 'Warehouse & Logistics',
    role: 'warehouse_staff',
    password: 'Store@12345',
    label: 'Warehouse (ID card test)',
    organisation: 'Indfurn',
    doj: '2026-07-01',
    blood_group: 'B+ve',
    phone: '7994146444',
    emergency_phone: '8714102523',
  },
];

export const TEST_ID_CARD_PNG = path.join(DATA_DIR, 'test-id-card-IN1026.png');

export function envFileBody(appUrl: string): string {
  return [
    '# >>> managed by `npm run dev:local` <<<',
    '# Local stand-in for Supabase (PGlite + a tiny Auth/REST/Storage server). LOCAL DEV ONLY.',
    '# To use a real Supabase project (cloud or self-hosted on a VPS) just replace this whole file',
    '# with the values from .env.example. Nothing in src/ changes.',
    `NEXT_PUBLIC_SUPABASE_URL=${API_URL}`,
    `NEXT_PUBLIC_SUPABASE_ANON_KEY=${ANON_KEY}`,
    `SUPABASE_SERVICE_ROLE_KEY=${SERVICE_ROLE_KEY}`,
    `NEXT_PUBLIC_APP_URL=${appUrl}`,
    'GST_MOCK_MODE=true',
    'PAYMENT_MOCK_MODE=true',
    'RAZORPAY_WEBHOOK_SECRET=local-dev-razorpay-webhook-secret',
    '',
  ].join('\n');
}
export const ENV_MARKER = '# >>> managed by `npm run dev:local` <<<';
