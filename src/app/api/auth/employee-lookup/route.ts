import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { EMPLOYEE_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { clientIp, rateLimit } from '@/lib/rate-limit';

const Body = z.object({ employee_code: z.string().max(40) });

/**
 * Pre-login greeting. Returns ONLY first name + designation for an active internal employee.
 * Never returns a token or session — the password step is always required.
 */
export async function POST(req: NextRequest) {
  const limited = rateLimit(`lookup:${clientIp(req.headers)}`, 20, 60_000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many attempts. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': String(limited.retryAfterSec) } });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ found: false }, { status: 400 });
  const code = normalizeEmployeeCode(parsed.data.employee_code);
  if (!EMPLOYEE_CODE_RE.test(code)) return NextResponse.json({ found: false });

  const { data } = await createAdminClient()
    .from('profiles')
    .select('full_name, designation, role, is_active, approval_status')
    .eq('employee_code', code)
    .maybeSingle();

  const internal = data && ['super_admin', 'sales_staff', 'warehouse_staff'].includes(data.role);
  if (!data || !internal || !data.is_active || data.approval_status !== 'APPROVED') {
    return NextResponse.json({ found: false }, { headers: { 'Cache-Control': 'no-store' } });
  }

  return NextResponse.json(
    { found: true, employee_code: code, first_name: String(data.full_name).split(/\s+/)[0], designation: data.designation },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
