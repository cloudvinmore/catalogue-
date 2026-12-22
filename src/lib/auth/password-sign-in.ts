import 'server-only';
import { headers } from 'next/headers';
import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SUPABASE_ANON_KEY, SUPABASE_URL, assertPublicEnv } from '@/lib/env';
import { admitSession, checkAndBindDevice, isOwnDevice, readDeviceKey } from '@/lib/device/lock';
import { roleAllowedInPortal, type Portal } from '@/lib/auth/portal';
import { accountLocked, clearFailures, recordFailure } from '@/lib/auth/attempts';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import type { UserRole } from '@/lib/types';

/**
 * The one password sign-in, behind all three doors: limiters, password, door and account checks, device lock, session
 * registration, and only then the session cookie. Call it from a server action (it writes cookies).
 */
export type SignInProfile = { role: UserRole; department: string | null; permissions: unknown; dealer_org_id: string | null };

export type PasswordSignIn =
  | { ok: true; userId: string; profile: SignInProfile; supabase: Awaited<ReturnType<typeof createClient>> }
  | { ok: false; error: string };

const NO_SESSION = 'Unable to sign you in. Please try again.';

export async function passwordSignIn(input: {
  code: string;
  email: string;
  password: string;
  portal: Portal;
  /** The per-account limiter's key. */
  attemptKey: string;
  /** The ONE failure message: wrong password, unknown ID, inactive or unapproved account, and wrong door all read the same. */
  genericError: string;
  /** Optional display-only client device hint (never trusted for auth). */
  deviceHint?: string | null;
  /** A further account check for this door (a dealer's firm must be active). Refusal reads like any other failure. */
  accept?: (profile: SignInProfile) => Promise<boolean>;
}): Promise<PasswordSignIn> {
  const { code, email, password, portal, attemptKey, genericError, deviceHint, accept } = input;
  const requestHeaders = await headers();
  const ip = clientIp(requestHeaders);
  const limit = rateLimit(`signin:${ip}:${code}`, 8, 10 * 60_000);
  if (!limit.ok) return { ok: false, error: `Too many attempts. Please try again in ${Math.ceil(limit.retryAfterSec / 60)} min.` };

  // Per account and address, plus a higher ceiling across all addresses. Unknown IDs are counted and locked the same way, so
  // nothing is revealed. The person's own registered phone is never locked out by guesses made elsewhere (SEC-04).
  const cookieValue = await readDeviceKey();
  const ownDevice = await isOwnDevice({ employeeCode: code }, cookieValue);
  const lock = await accountLocked(attemptKey, { ip, ownDevice });
  if (lock.locked) return { ok: false, error: `Too many attempts. Please try again in ${lock.retryAfterMin} min.` };

  // The password is checked on a throwaway client that stores nothing: no sb- cookie exists until the door AND device
  // checks have passed.
  assertPublicEnv();
  const check = createSupabaseClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await check.auth.signInWithPassword({ email, password });
  if (error || !data.user || !data.session) {
    await recordFailure(attemptKey, ip);
    return { ok: false, error: genericError };
  }
  const refuse = async (message: string): Promise<PasswordSignIn> => {
    await check.auth.signOut({ scope: 'local' });
    return { ok: false, error: message };
  };

  // Service role: while the device lock is enforced, a session that is not registered yet can read nothing.
  const { data: profile } = await createAdminClient()
    .from('profiles')
    .select('role, department, permissions, dealer_org_id, is_active, approval_status')
    .eq('id', data.user.id)
    .maybeSingle();

  // Active + approved account at the right door, else the same generic answer (the owner ID is never confirmed on /login).
  if (!profile || !profile.is_active || profile.approval_status !== 'APPROVED' || !roleAllowedInPortal(portal, profile.role) || (accept && !(await accept(profile as SignInProfile)))) {
    await recordFailure(attemptKey, ip);
    return refuse(genericError);
  }

  // Single-device lock. A block is said only after a correct password, and is not counted by the account limiter.
  const device = await checkAndBindDevice({
    profileId: data.user.id,
    employeeCode: code,
    portal,
    cookieValue,
    headers: requestHeaders,
    deviceHint,
  });
  if (!device.allowed) return refuse(device.error);
  if (!(await admitSession(device, data.session.access_token, data.user.id))) return refuse(NO_SESSION);
  const supabase = await createClient();
  const { error: sessionError } = await supabase.auth.setSession({ access_token: data.session.access_token, refresh_token: data.session.refresh_token });
  if (sessionError) return refuse(NO_SESSION);
  await clearFailures(attemptKey);
  return { ok: true, userId: data.user.id, profile: profile as SignInProfile, supabase };
}
