import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { deviceSummary } from './ua';

/**
 * A team's personal devices for /team. The device tables have no RLS policies, so this is the service role, and NEITHER
 * function checks who is asking: the caller must first prove, with the person's own session, that every id given here is a
 * direct report of the team being managed (never the owner or a manager).
 */

export type TeamDeviceRecord = { ua_summary: string | null; bound_at: string; last_seen_at: string | null };

/** profile id -> its live personal device record, or null for none. Null overall when the devices cannot be read. */
export async function readTeamDeviceDetails(profileIds: readonly string[]): Promise<Record<string, TeamDeviceRecord | null> | null> {
  if (!profileIds.length) return {};
  const { data, error } = await createAdminClient()
    .from('staff_devices')
    .select('profile_id, ua_summary, bound_at, last_seen_at')
    .in('profile_id', profileIds as string[])
    .eq('kind', 'personal')
    .is('revoked_at', null);
  if (error) {
    console.error('[device] team read', error.message);
    return null;
  }
  const bound = new Map(
    (data ?? []).map((d) => [
      d.profile_id as string,
      { ua_summary: (d.ua_summary as string | null) ?? null, bound_at: String(d.bound_at), last_seen_at: (d.last_seen_at as string | null) ?? null },
    ]),
  );
  return Object.fromEntries(profileIds.map((id) => [id, bound.get(id) ?? null]));
}

/** profile id -> its live personal device line, or null for none. Null overall when the devices cannot be read. */
export async function readTeamDevices(profileIds: readonly string[]): Promise<Record<string, string | null> | null> {
  const details = await readTeamDeviceDetails(profileIds);
  if (!details) return null;
  return Object.fromEntries(Object.entries(details).map(([id, d]) => [id, d ? deviceSummary(d) : null]));
}

/** Unbinds the person's own device and ends all their sessions; their next sign-in registers the device they use. */
export async function resetPersonalDevice(profileId: string, removePasskeys: boolean): Promise<string | null> {
  const admin = createAdminClient();
  const failed = (step: string, message: string) => {
    console.error(`[device] team reset: ${step}`, message);
    return 'Unable to reset the device. Please try again.';
  };
  // Revoked first: if a later step fails, the old device already counts for nothing while the lock is enforced.
  const { error: deviceError } = await admin
    .from('staff_devices')
    .update({ revoked_at: new Date().toISOString() })
    .eq('profile_id', profileId)
    .eq('kind', 'personal')
    .is('revoked_at', null);
  if (deviceError) return failed('device', deviceError.message);
  const { error: sessionError } = await admin.from('auth_device_sessions').delete().eq('profile_id', profileId);
  if (sessionError) return failed('sessions', sessionError.message);
  if (removePasskeys) {
    const { error } = await admin.from('user_passkeys').delete().eq('user_id', profileId);
    if (error) {
      console.error('[device] team reset: passkeys', error.message);
      return 'The device was reset, but Face ID and fingerprint sign-ins were not removed. Please try again.';
    }
  }
  return null;
}
