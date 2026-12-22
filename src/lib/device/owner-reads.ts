import 'server-only';
import { createClient } from '@/lib/supabase/server';
import type { DeviceLockMode } from './lock';
import { isTodayInIndia } from './ua';

/** Reads for the owner's screens, through the owner's own session (the RPCs refuse everyone else). */

type Client = Awaited<ReturnType<typeof createClient>>;

export type DeviceRecord = {
  id: string;
  kind: 'personal' | 'shared' | 'dealer';
  profile_id: string | null;
  label: string | null;
  ua_summary: string | null;
  bound_at: string;
  last_seen_at: string | null;
};
export type DeviceOverview = { mode: DeviceLockMode; devices: DeviceRecord[]; unlocked: string[] };
export type DeviceBlock = {
  id: number;
  profile_id: string | null;
  employee_code: string | null;
  full_name: string | null;
  reason: 'other_device' | 'no_key' | 'unregistered_session' | 'shared_not_allowed';
  portal: string | null;
  ua_summary: string | null;
  ip_hint: string | null;
  created_at: string;
};

/** Null when the owner functions are not there yet (029 not pasted in Cloud) or the call failed. */
export async function getDeviceOverview(client?: Client): Promise<DeviceOverview | null> {
  const { data, error } = await (client ?? (await createClient())).rpc('admin_list_staff_devices');
  if (error) console.error('[device] overview', error.message);
  return error ? null : (data as DeviceOverview);
}

export async function listDeviceBlocks(days: number, client?: Client): Promise<DeviceBlock[]> {
  const { data, error } = await (client ?? (await createClient())).rpc('admin_list_device_blocks', { p_days: days });
  if (error) console.error('[device] blocks', error.message);
  return (data ?? []) as DeviceBlock[];
}

/**
 * Today's refused sign-ins for the owner's Home and Bell (India time). Sessions ended by a reset or "Sign out everyone"
 * (`unregistered_session`) are not sign-ins and are not counted. In audit mode these were let in.
 * `client`: pass the request's own when calling from inside a cache, which cannot read cookies.
 */
export async function countBlockedSignInsToday(client?: Client): Promise<{ count: number; mode: DeviceLockMode }> {
  const overview = await getDeviceOverview(client);
  if (!overview || overview.mode === 'off') return { count: 0, mode: 'off' };
  const blocks = await listDeviceBlocks(2, client);
  return { count: blocks.filter((b) => b.reason !== 'unregistered_session' && isTodayInIndia(b.created_at)).length, mode: overview.mode };
}
