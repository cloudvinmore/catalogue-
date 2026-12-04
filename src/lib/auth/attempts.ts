import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

/**
 * Per-account sign-in limiter (migration 011: auth_attempts, service role only). It counts in the database, so it holds
 * across servers and whatever address the guesses come from. Ten failures in 15 minutes lock the account for that window.
 */
const MAX_FAILURES = 10;
const WINDOW_S = 15 * 60;
const clip = (key: string) => key.slice(0, 120); // the column's limit; passkey credential ids can be long

export const signInKey = (employeeCode: string) => `signin:${employeeCode.trim().toUpperCase()}`;

export async function accountLocked(key: string): Promise<{ locked: boolean; retryAfterMin: number }> {
  const { data, error } = await createAdminClient().rpc('auth_fail_count', { p_key: clip(key), p_window_seconds: WINDOW_S });
  // A broken limiter must not stop the whole showroom signing in; the password check itself still applies.
  if (error) console.error('[auth] attempt count failed', error.message);
  return { locked: Number(data ?? 0) >= MAX_FAILURES, retryAfterMin: WINDOW_S / 60 };
}

export async function recordFailure(key: string, ip: string): Promise<void> {
  const { error } = await createAdminClient().rpc('auth_fail', { p_key: clip(key), p_ip: ip });
  if (error) console.error('[auth] attempt not recorded', error.message);
}

export async function clearFailures(key: string): Promise<void> {
  const { error } = await createAdminClient().rpc('auth_fail_clear', { p_key: clip(key) });
  if (error) console.error('[auth] attempts not cleared', error.message);
}
