import { NextResponse } from 'next/server';
import { verifyAuthenticationResponse, type AuthenticationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { employeeEmail } from '@/lib/auth/employee';
import { isInternalRole } from '@/lib/auth/roles';
import { parsePortal, roleAllowedInPortal } from '@/lib/auth/portal';
import { effectivePermissions, getHomeRouteForUser, getPostSignInRoute } from '@/lib/auth/permissions';
import type { UserRole } from '@/lib/types';
import { deactivateVisit } from '@/lib/customer-session';
import { clearPresentMode } from '@/lib/present';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { accountLocked, clearFailures, recordFailure } from '@/lib/auth/attempts';
import { PasskeyHostError, relyingParty } from '@/lib/webauthn/rp';
import { consumeChallenge, fromB64, passkeyByCredential } from '@/lib/webauthn/store';
import { admitSession, checkAndBindDevice, isOwnDevice, readDeviceKey } from '@/lib/device/lock';

const noStore = { 'Cache-Control': 'no-store' };
const GENERIC = 'Unable to sign in with Face ID or fingerprint. Please use your password instead.';
const fail = (error = GENERIC, status = 401) => NextResponse.json({ error }, { status, headers: noStore });

const Body = z.object({
  challengeId: z.string().uuid(),
  response: z.custom<AuthenticationResponseJSON>((v) => typeof v === 'object' && v !== null && 'id' in v && 'response' in v),
  portal: z.string().optional(),
  next: z.string().optional(),
  deviceHint: z.string().max(120).optional(),
});

/**
 * Verifies the signed WebAuthn assertion (challenge, origin, rpID, signature, counter, user verification), applies the
 * same role/active checks as the password sign-in, then mints a normal Supabase session for that user. The session is
 * created by redeeming a one-time link generated with the service role (works with real Supabase and the local stand-in).
 * The single-device check runs BEFORE that link is generated: a blocked device is never given a session.
 */
export async function POST(req: Request) {
  if (!rateLimit(`pk-login:${clientIp(req.headers)}`, 20, 10 * 60_000).ok) return fail('Too many attempts. Please wait a few minutes.', 429);
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Unable to process this request. Please try again.', 400);
  const { challengeId, response, next, deviceHint } = parsed.data;
  const portal = parsePortal(parsed.data.portal);

  // Per credential and address, plus a higher ceiling across all addresses, on top of the per-address limit above. A
  // credential id is not secret (the options route lists it for a typed ID), so the owner of the passkey signing in on
  // their own registered phone is never locked out by bogus attempts made elsewhere (SEC-04).
  const key = `passkey:${String(response.id)}`;
  const ip = clientIp(req.headers);
  const passkey = await passkeyByCredential(response.id);
  const cookieValue = await readDeviceKey();
  const ownDevice = passkey ? await isOwnDevice({ profileId: passkey.user_id }, cookieValue) : false;
  if ((await accountLocked(key, { ip, ownDevice })).locked) return fail('Too many attempts. Please wait a few minutes.', 429);
  const deny = async () => {
    await recordFailure(key, ip);
    return fail();
  };

  let rp: { rpID: string; origin: string };
  try {
    rp = relyingParty(req.headers);
  } catch (e) {
    if (e instanceof PasskeyHostError) return fail(e.message, 400);
    throw e;
  }

  const challenge = await consumeChallenge(challengeId, 'authenticate');
  if (!challenge || challenge.rp_id !== rp.rpID || challenge.origin !== rp.origin) return deny();

  if (!passkey) return deny();
  if (challenge.user_id && challenge.user_id !== passkey.user_id) return deny();

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from('profiles')
    .select('id, employee_code, role, department, permissions, is_active, approval_status')
    .eq('id', passkey.user_id)
    .maybeSingle();
  // Wrong door gets the same generic failure as an inactive account: an owner passkey on /login reveals nothing.
  if (!profile?.employee_code || !profile.is_active || profile.approval_status !== 'APPROVED' || !isInternalRole(profile.role) || !roleAllowedInPortal(portal, profile.role)) {
    return deny();
  }

  let verified;
  try {
    verified = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
      credential: { id: passkey.credential_id, publicKey: fromB64(passkey.public_key), counter: Number(passkey.counter), transports: passkey.transports as AuthenticatorTransport[] },
    });
  } catch {
    return deny();
  }
  if (!verified.verified) return deny();
  await clearFailures(key);

  await admin.from('user_passkeys').update({ counter: verified.authenticationInfo.newCounter, last_used_at: new Date().toISOString() }).eq('id', passkey.id);

  // A synced passkey on a second phone proves the person, not the device.
  const device = await checkAndBindDevice({
    profileId: profile.id,
    employeeCode: profile.employee_code,
    portal,
    cookieValue,
    headers: req.headers,
    deviceHint,
  });
  if (!device.allowed) return fail(device.error, 403);

  const { data: link, error: linkError } = await admin.auth.admin.generateLink({ type: 'magiclink', email: employeeEmail(profile.employee_code) });
  const tokenHash = link?.properties?.hashed_token;
  if (linkError || !tokenHash) return fail('Unable to sign you in. Please use your password instead.', 500);

  const supabase = await createClient();
  const { data: session, error } = await supabase.auth.verifyOtp({ type: 'magiclink', token_hash: tokenHash });
  if (error || session.user?.id !== profile.id || !session.session || !(await admitSession(device, session.session.access_token, profile.id))) {
    await supabase.auth.signOut({ scope: 'local' });
    return fail('Unable to sign you in. Please use your password instead.', 500);
  }
  await deactivateVisit(); // never inherit the previous person's active customer on a shared device
  await clearPresentMode();
  const role = profile.role as UserRole;
  const who = { role, department: profile.department, permissions: effectivePermissions(role, profile.department, profile.permissions) };
  let target = getPostSignInRoute(who, next);
  if (portal === 'staff' && (target === '/admin' || target.startsWith('/admin/'))) target = getHomeRouteForUser(who);
  return NextResponse.json({ ok: true, redirect: target }, { headers: noStore });
}
