import { NextResponse } from 'next/server';
import { generateRegistrationOptions } from '@simplewebauthn/server';
import { isInternalRole } from '@/lib/auth/roles';
import { getSessionProfile } from '@/lib/auth/session';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { PasskeyHostError, relyingParty } from '@/lib/webauthn/rp';
import { passkeysForUser, saveChallenge } from '@/lib/webauthn/store';

const noStore = { 'Cache-Control': 'no-store' };

/** Step 1 of "Enable Face ID / fingerprint on this device". Needs a signed-in session. */
export async function POST(req: Request) {
  const profile = await getSessionProfile();
  if (!profile || !isInternalRole(profile.role)) return NextResponse.json({ error: 'Please sign in first.' }, { status: 401, headers: noStore });
  if (profile.mustChangePassword) return NextResponse.json({ error: 'Set a new password first.' }, { status: 403, headers: noStore });
  if (!rateLimit(`pk-reg:${clientIp(req.headers)}:${profile.id}`, 15, 10 * 60_000).ok) {
    return NextResponse.json({ error: 'Too many attempts. Please wait a few minutes.' }, { status: 429, headers: noStore });
  }

  let rp: { rpID: string; origin: string };
  try {
    rp = relyingParty(req.headers);
  } catch (e) {
    if (e instanceof PasskeyHostError) return NextResponse.json({ error: e.message }, { status: 400, headers: noStore });
    throw e;
  }

  const existing = await passkeysForUser(profile.id);
  const options = await generateRegistrationOptions({
    rpName: 'INDFURN',
    rpID: rp.rpID,
    userName: profile.employee_code ?? profile.id,
    userDisplayName: profile.full_name,
    userID: new TextEncoder().encode(profile.id),
    attestationType: 'none',
    excludeCredentials: existing.map((p) => ({ id: p.credential_id, transports: p.transports as AuthenticatorTransport[] })),
    // Platform authenticators only: this phone/laptop's own Face ID, fingerprint or Windows Hello. Biometric check required.
    authenticatorSelection: { authenticatorAttachment: 'platform', residentKey: 'preferred', userVerification: 'required' },
  });
  const challengeId = await saveChallenge({ challenge: options.challenge, purpose: 'register', userId: profile.id, rpID: rp.rpID, origin: rp.origin });
  return NextResponse.json({ options, challengeId }, { headers: noStore });
}
