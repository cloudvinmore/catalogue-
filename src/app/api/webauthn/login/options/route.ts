import { NextResponse } from 'next/server';
import { generateAuthenticationOptions } from '@simplewebauthn/server';
import { z } from 'zod';
import { EMPLOYEE_CODE_RE, normalizeEmployeeCode } from '@/lib/auth/employee';
import { parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import { isInternalRole } from '@/lib/auth/roles';
import { createAdminClient } from '@/lib/supabase/admin';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { PasskeyHostError, relyingParty } from '@/lib/webauthn/rp';
import { passkeysForUser, saveChallenge } from '@/lib/webauthn/store';

const noStore = { 'Cache-Control': 'no-store' };
const Body = z.object({ employee_code: z.string().max(40).optional(), portal: z.string().optional() });

/**
 * Pre-login: options for "Unlock with Face ID / fingerprint".
 *   - with an employee ID (staff portal): only that person's registered devices are offered;
 *   - without one (owner portal 1-tap): the browser shows the passkeys it holds for this site.
 * Unknown, inactive, unapproved and wrong-door IDs all get the same 404 `no_passkey` as an account with no device.
 * Nothing here signs anyone in; /verify checks the signed assertion.
 */
export async function POST(req: Request) {
  if (!rateLimit(`pk-login-opt:${clientIp(req.headers)}`, 30, 10 * 60_000).ok) {
    return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes.' }, { status: 429, headers: noStore });
  }
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: 'Unable to process this request. Please try again.' }, { status: 400, headers: noStore });
  const portal = parsePortal(parsed.data.portal);

  let rp: { rpID: string; origin: string };
  try {
    rp = relyingParty(req.headers);
  } catch (e) {
    if (e instanceof PasskeyHostError) return NextResponse.json({ error: e.message }, { status: 400, headers: noStore });
    throw e;
  }

  let userId: string | null = null;
  let allowCredentials: { id: string; transports?: AuthenticatorTransport[] }[] | undefined;
  const code = parsed.data.employee_code ? normalizeEmployeeCode(parsed.data.employee_code) : '';
  if (code) {
    if (!EMPLOYEE_CODE_RE.test(code)) return NextResponse.json({ error: 'no_passkey' }, { status: 404, headers: noStore });
    const { data: p } = await createAdminClient().from('profiles').select('id, role, is_active, approval_status').eq('employee_code', code).maybeSingle();
    if (!p || !isInternalRole(p.role) || !p.is_active || p.approval_status !== 'APPROVED' || !roleAllowedInPortal(portal, p.role)) {
      return NextResponse.json({ error: 'no_passkey' }, { status: 404, headers: noStore });
    }
    const keys = await passkeysForUser(p.id);
    if (keys.length === 0) return NextResponse.json({ error: 'no_passkey' }, { status: 404, headers: noStore });
    userId = p.id;
    allowCredentials = keys.map((k) => ({ id: k.credential_id, transports: k.transports as AuthenticatorTransport[] }));
  }

  const options = await generateAuthenticationOptions({ rpID: rp.rpID, allowCredentials, userVerification: 'required' });
  const challengeId = await saveChallenge({ challenge: options.challenge, purpose: 'authenticate', userId, rpID: rp.rpID, origin: rp.origin });
  return NextResponse.json({ options, challengeId }, { headers: noStore });
}
