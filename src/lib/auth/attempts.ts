import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Sign-in limiter (migration 011: auth_attempts, service role only; 034: counted per address too). It counts in the
 * database, so it holds across servers. Two thresholds in a 15-minute window, so a stranger cannot lock someone out:
 *   - 10 failures of one account from ONE address lock that address for that account;
 *   - 50 failures of one account from ALL addresses lock the account everywhere (a spread-out guessing run).
 * The person's own registered device (`isOwnDevice`, src/lib/device/lock.ts) is never locked out by either.
 */
const MAX_PER_ADDRESS = 10;
const MAX_PER_ACCOUNT = 50;
const WINDOW_S = 15 * 60;
const clip = (key: string) => key.slice(0, 120); // the column's limit; passkey credential ids can be long

export const signInKey = (employeeCode: string) => `signin:${employeeCode.trim().toUpperCase()}`;

export async function accountLocked(key: string, from: { ip: string; ownDevice?: boolean }): Promise<{ locked: boolean; retryAfterMin: number }> {
  const unlocked = { locked: false, retryAfterMin: 0 };
  if (from.ownDevice) return unlocked;
  const admin = createAdminClient();
  const [byAddress, byAccount] = await Promise.all([
    admin.rpc('auth_fail_count_ip', { p_key: clip(key), p_ip: from.ip, p_window_seconds: WINDOW_S }),
    admin.rpc('auth_fail_count', { p_key: clip(key), p_window_seconds: WINDOW_S }),
  ]);
  // A broken limiter must not stop the whole showroom signing in; the password check itself still applies.
  if (byAddress.error) console.error('[auth] attempt count (address) failed', byAddress.error.message);
  if (byAccount.error) console.error('[auth] attempt count failed', byAccount.error.message);
  const locked = Number(byAddress.data ?? 0) >= MAX_PER_ADDRESS || Number(byAccount.data ?? 0) >= MAX_PER_ACCOUNT;
  return locked ? { locked, retryAfterMin: WINDOW_S / 60 } : unlocked;
}

/** One row per failure, with the address it came from (both thresholds count these rows). */
export async function recordFailure(key: string, ip: string): Promise<void> {
  const { error } = await createAdminClient().rpc('auth_fail', { p_key: clip(key), p_ip: ip });
  if (error) console.error('[auth] attempt not recorded', error.message);
}

/**
 * Wrong passwords typed at the Present-mode exit: 5 in 15 minutes end the session (fail-closed). Counted in the same table as
 * the sign-in limiter, so a server restart or a second server never resets it. Per person, not per address: whoever holds the
 * tablet is the one guessing.
 */
export const PRESENT_EXIT_MAX_FAILURES = 5;
export const presentExitKey = (uid: string) => `present-exit:${uid}`;

/** Wrong exit passwords in the window, or null when the limiter could not be read (the caller refuses rather than guesses). */
export async function presentExitFailures(uid: string): Promise<number | null> {
  const { data, error } = await createAdminClient().rpc('auth_fail_count', { p_key: presentExitKey(uid), p_window_seconds: WINDOW_S });
  if (error) {
    console.error('[auth] present exit count failed', error.message);
    return null;
  }
  return Number(data ?? 0);
}

/** Counts one wrong exit password; returns how many there are now in the window (null when it could not be recorded). */
export async function recordPresentExitFailure(uid: string, ip: string): Promise<number | null> {
  const { data, error } = await createAdminClient().rpc('auth_fail', { p_key: presentExitKey(uid), p_ip: ip });
  if (error) {
    console.error('[auth] present exit failure not recorded', error.message);
    return null;
  }
  return Number(data ?? 0);
}

/**
 * Wrong passwords typed at a dealer's "Show prices": 5 in 15 minutes end the session (fail-closed). Per login, not per address:
 * whoever holds the phone is the one guessing.
 */
export const DEALER_REVEAL_MAX_FAILURES = 5;
export const dealerRevealKey = (uid: string) => `dealer-reveal:${uid}`;

/**
 * Counts a try BEFORE the password is checked, so tries sent side by side cannot all get in under the limit; a correct password
 * clears the count. Returns the tries now in the window, or null when it could not be recorded (the caller refuses).
 */
export async function countAttempt(key: string, ip: string): Promise<number | null> {
  const { data, error } = await createAdminClient().rpc('auth_fail', { p_key: clip(key), p_ip: ip });
  if (error) {
    console.error('[auth] attempt not recorded', error.message);
    return null;
  }
  return Number(data ?? 0);
}

/** Clears every address's failures for the account (a correct sign-in, or an owner / manager password reset). */
export async function clearFailures(key: string): Promise<void> {
  const { error } = await createAdminClient().rpc('auth_fail_clear', { p_key: clip(key) });
  if (error) console.error('[auth] attempts not cleared', error.message);
}
