import { NextResponse, type NextRequest } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { CARD_TOKEN_RE, EMPLOYEE_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import { isInternalRole } from '@/lib/auth/roles';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { signAvatar } from '@/lib/staff-card';
import { passkeysForUser } from '@/lib/webauthn/store';

const Body = z
  .object({ employee_code: z.string().max(40).optional(), cardToken: z.string().toLowerCase().regex(CARD_TOKEN_RE).optional(), portal: z.string().optional() })
  .refine((b) => (b.employee_code === undefined) !== (b.cardToken === undefined));
const noStore = { 'Cache-Control': 'no-store' };

/**
 * Pre-login greeting for the portal the person is standing at. A typed ID (guessable) gets ONLY the first name and whether
 * a Face ID / fingerprint device exists (to pick the first button), and only for an active, approved account whose role
 * belongs to this portal. Unknown, inactive, unapproved and wrong-door IDs (e.g. the owner's ID on /login) all get the
 * identical `{ found: false }`. Never returns a token or session: the password or passkey step is always required.
 * A scanned card link (`cardToken`, 192-bit) also gets designation, department and portrait, which its public card already
 * shows. The owner is never resolved from a card link.
 */
export async function POST(req: NextRequest) {
  const limited = rateLimit(`lookup:${clientIp(req.headers)}`, 20, 60_000);
  if (!limited.ok) {
    return NextResponse.json({ error: 'Too many attempts. Wait a minute and try again.' }, { status: 429, headers: { 'Retry-After': String(limited.retryAfterSec), ...noStore } });
  }

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ found: false }, { status: 400 });
  const portal = parsePortal(parsed.data.portal);
  const { cardToken } = parsed.data;
  const typed = normalizeEmployeeCode(parsed.data.employee_code ?? '');
  if (!cardToken && !EMPLOYEE_CODE_RE.test(typed)) return NextResponse.json({ found: false }, { headers: noStore });

  const { data } = await createAdminClient()
    .from('profiles')
    .select('id, employee_code, full_name, designation, department, avatar_path, role, is_active, approval_status')
    .eq(cardToken ? 'id_card_token' : 'employee_code', cardToken ?? typed)
    .maybeSingle();

  if (!data || !isInternalRole(data.role) || !data.is_active || data.approval_status !== 'APPROVED' || !roleAllowedInPortal(portal, data.role) || (cardToken && data.role === 'super_admin')) {
    return NextResponse.json({ found: false }, { headers: noStore });
  }

  const hasPasskey = (await passkeysForUser(data.id)).length > 0;
  return NextResponse.json(
    {
      found: true,
      employee_code: data.employee_code,
      first_name: String(data.full_name).split(/\s+/)[0],
      hasPasskey,
      // Not for a typed ID: the staff roster must not be listable job by job from outside (SEC-05).
      ...(cardToken ? { designation: data.designation, department: data.department, avatarUrl: await signAvatar(data.avatar_path) } : {}),
    },
    { headers: noStore },
  );
}
