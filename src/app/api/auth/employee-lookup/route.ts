import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { EMPLOYEE_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { otherPortal, parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { passkeysForUser } from '@/lib/webauthn/store';

const Body = z.object({ employee_code: z.string().max(40), portal: z.string().optional() });
const noStore = { 'Cache-Control': 'no-store' };

/**
 * Pre-login greeting for the portal the person is standing at. Returns ONLY first name, designation and whether a
 * Face ID / fingerprint device exists (to pick the first button), and only for an active account whose role belongs to
 * this portal. Never returns a token or session: the password or passkey step is always required.
 */
export async function POST(req: NextRequest) {
  const limited = rateLimit(`lookup:${clientIp(req.headers)}`, 20, 60_000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many attempts. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': String(limited.retryAfterSec), ...noStore } });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ found: false }, { status: 400 });
  const portal = parsePortal(parsed.data.portal);
  const code = normalizeEmployeeCode(parsed.data.employee_code);
  if (!EMPLOYEE_CODE_RE.test(code)) return NextResponse.json({ found: false }, { headers: noStore });

  const { data } = await createAdminClient()
    .from('profiles')
    .select('id, full_name, designation, role, is_active, approval_status')
    .eq('employee_code', code)
    .maybeSingle();

  const internal = data && ['super_admin', 'sales_staff', 'warehouse_staff'].includes(data.role);
  if (!data || !internal || !data.is_active || data.approval_status !== 'APPROVED') return NextResponse.json({ found: false }, { headers: noStore });
  if (!roleAllowedInPortal(portal, data.role)) return NextResponse.json({ found: false, wrongPortal: otherPortal(portal) }, { headers: noStore });

  const hasPasskey = (await passkeysForUser(data.id)).length > 0;
  return NextResponse.json(
    { found: true, employee_code: code, first_name: String(data.full_name).split(/\s+/)[0], designation: data.designation, hasPasskey },
    { headers: noStore },
  );
}
