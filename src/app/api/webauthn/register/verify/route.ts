import { NextResponse } from 'next/server';
import { verifyRegistrationResponse, type RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { isInternalRole } from '@/lib/auth/roles';
import { getSessionProfile } from '@/lib/auth/session';
import { createAdminClient } from '@/lib/supabase/admin';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { PasskeyHostError, relyingParty } from '@/lib/webauthn/rp';
import { consumeChallenge, passkeyByCredential, toB64 } from '@/lib/webauthn/store';

const noStore = { 'Cache-Control': 'no-store' };
const fail = (error: string, status = 400) => NextResponse.json({ error }, { status, headers: noStore });

const Body = z.object({
  challengeId: z.string().uuid(),
  response: z.custom<RegistrationResponseJSON>((v) => typeof v === 'object' && v !== null && 'id' in v && 'response' in v),
  deviceName: z.string().trim().max(60).optional(),
});

/** Step 2: verify the attestation, then store the PUBLIC key for this user. */
export async function POST(req: Request) {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) return fail('Sign in first.', 401);
  if (profile.mustChangePassword) return fail('Set a new password first.', 403);
  if (!rateLimit(`pk-regv:${clientIp(req.headers)}:${profile.id}`, 15, 10 * 60_000).ok) return fail('Too many attempts. Please wait a few minutes.', 429);

  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return fail('Unable to process this request. Please try again.');
  const { challengeId, response, deviceName } = parsed.data;

  let rp: { rpID: string; origin: string };
  try {
    rp = relyingParty(req.headers);
  } catch (e) {
    if (e instanceof PasskeyHostError) return fail(e.message);
    throw e;
  }

  const challenge = await consumeChallenge(challengeId, 'register');
  if (!challenge || challenge.user_id !== profile.id || challenge.rp_id !== rp.rpID || challenge.origin !== rp.origin) {
    return fail('This request has expired. Please try again.');
  }

  let verified;
  try {
    verified = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge.challenge,
      expectedOrigin: rp.origin,
      expectedRPID: rp.rpID,
      requireUserVerification: true,
    });
  } catch {
    return fail('Unable to verify this device. Please try again.');
  }
  if (!verified.verified || !verified.registrationInfo) return fail('Unable to verify this device. Please try again.');

  const { credential } = verified.registrationInfo;
  if (await passkeyByCredential(credential.id)) return fail('This device is already registered.');

  const { error } = await createAdminClient().from('user_passkeys').insert({
    user_id: profile.id,
    credential_id: credential.id,
    public_key: toB64(credential.publicKey),
    counter: credential.counter,
    transports: credential.transports ?? response.response.transports ?? [],
    device_name: deviceName || null,
  });
  if (error) return fail('Unable to save this device. Please try again.', 500);
  return NextResponse.json({ ok: true }, { headers: noStore });
}
