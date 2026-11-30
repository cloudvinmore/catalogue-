import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { EMPLOYEE_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import { isInternalRole } from '@/lib/auth/roles';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { passkeysForUser } from '@/lib/webauthn/store';

const Body = z.object({ employee_code: z.string().max(40), portal: z.string().optional() });
const noStore = { 'Cache-Control': 'no-store' };

/**
 * Pre-login greeting for the portal the person is standing at. Returns ONLY first name, designation and whether a
 * Face ID / fingerprint device exists (to pick the first button), and only for an active, approved account whose role
 * belongs to this portal. Unknown, inactive, unapproved and wrong-door IDs (e.g. the owner's ID on /login) all get the
 * identical `{ found: false }`. Never returns a token or session: the password or passkey step is always required.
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

  if (!data || !isInternalRole(data.role) || !data.is_active || data.approval_status !== 'APPROVED' || !roleAllowedInPortal(portal, data.role)) {
    return NextResponse.json({ found: false }, { headers: noStore });
  }

  const hasPasskey = (await passkeysForUser(data.id)).length > 0;
  return NextResponse.json(
    { found: true, employee_code: code, first_name: String(data.full_name).split(/\s+/)[0], designation: data.designation, hasPasskey },
    { headers: noStore },
  );
}
