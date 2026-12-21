import 'server-only';
import { cookies } from 'next/headers';
import { createAdminClient } from '@/lib/supabase/admin';
import { isHttpsRequest } from '@/lib/customer-session';
import { clientIp } from '@/lib/rate-limit';
import type { Portal } from '@/lib/auth/portal';
import type { createClient } from '@/lib/supabase/server';
import { DEVICE_COOKIE, deviceCookieOptions, hashDeviceKey, mintDeviceKey, parseDeviceKey, sessionIdOf } from './device-key';
import { parseDeviceInfo, sanitizeDeviceHint } from '@/lib/device-info';
import { summarizeUserAgent } from './ua';

/**
 * Single-device lock (migration 029), server side. The device tables have no RLS policies, so this uses the service role:
 * call it only after the password or passkey is proven, or with a user id taken from a verified session.
 */
export type DeviceLockMode = 'off' | 'audit' | 'enforce';
export type BlockReason = 'other_device' | 'no_key' | 'unregistered_session' | 'shared_not_allowed';

export const DEVICE_BLOCKED_ERROR = 'This account is locked to another registered device. Ask your manager to reset it.';
/** The owner door has no manager above it. */
export const OWNER_BLOCKED_ERROR =
  'This account is locked to another registered device. Sign in on that device and reset it under Admin, Staff, or run the break-glass device reset.';
export const DEALER_BLOCKED_ERROR = 'This dealer account is locked to another phone. Ask your INDFURN salesperson for a re-install code.';
const CHECK_FAILED = 'Could not check this device. Try again.';
export const OWNER_ON_TABLET_ERROR = 'Owner login is disabled on shared showroom tablets. Use your personal phone or PC.';

/**
 * Development only: localhost is a different "device" from the live domain while both use the same Cloud project.
 * It skips the binding comparison, nothing else, and never in a production build.
 */
export const deviceLockDevBypass = () => process.env.NODE_ENV !== 'production' && process.env.DEVICE_LOCK_DEV_BYPASS === 'true';

type Admin = ReturnType<typeof createAdminClient>;

/** Throws when the setting cannot be read; a missing row (029 not applied yet) is 'off'. */
export async function readLockMode(admin: Admin = createAdminClient()): Promise<DeviceLockMode> {
  const { data, error } = await admin.from('app_settings').select('value').eq('key', 'device_lock').maybeSingle();
  if (error) throw new Error(error.message);
  const mode = (data?.value as { mode?: unknown } | null)?.mode;
  return mode === 'audit' || mode === 'enforce' ? mode : 'off';
}

export async function readDeviceKey(): Promise<string | null> {
  return parseDeviceKey((await cookies()).get(DEVICE_COOKIE)?.value);
}

/** Only from a server action or route handler (cookies cannot be written while rendering). */
export async function setDeviceCookie(key: string): Promise<void> {
  (await cookies()).set(DEVICE_COOKIE, key, deviceCookieOptions(await isHttpsRequest()));
}

/**
 * Is this browser the person's OWN live registered device (their personal phone, or their dealer phone)? Shared tablets
 * never count. Used before the password is checked, only to exempt that device from the account lockout, so someone
 * guessing elsewhere can never lock a person out of their own phone. It grants nothing else. Pass the profile id when it
 * is known (passkey), else the Staff / Dealer ID.
 */
export async function isOwnDevice(who: { profileId?: string | null; employeeCode?: string | null }, cookieValue: string | null): Promise<boolean> {
  const cookie = parseDeviceKey(cookieValue);
  if (!cookie || (!who.profileId && !who.employeeCode)) return false;
  try {
    const admin = createAdminClient();
    const [{ data: device }, person] = await Promise.all([
      admin.from('staff_devices').select('kind, profile_id, revoked_at').eq('key_hash', hashDeviceKey(cookie)).maybeSingle(),
      who.profileId ? Promise.resolve({ data: { id: who.profileId } }) : admin.from('profiles').select('id').eq('employee_code', who.employeeCode!).maybeSingle(),
    ]);
    const id = person.data?.id;
    return Boolean(id && device && !device.revoked_at && (device.kind === 'personal' || device.kind === 'dealer') && device.profile_id === id);
  } catch (e) {
    console.error('[device] own-device check failed', e);
    return false;
  }
}

/** The address with its last part removed: enough to tell showroom Wi-Fi from elsewhere. */
function ipHint(headers: Headers): string | null {
  const ip = clientIp(headers);
  if (ip === 'unknown') return null;
  return ip.includes(':') ? `${ip.split(':').slice(0, 3).join(':')}:…` : ip.replace(/\.\d+$/, '.x');
}

export async function logBlock(event: { profileId: string; employeeCode: string | null; reason: BlockReason; portal: Portal | null; headers: Headers; deviceHint?: string | null }): Promise<void> {
  const { error } = await createAdminClient().from('device_block_events').insert({
    profile_id: event.profileId,
    employee_code: event.employeeCode,
    reason: event.reason,
    portal: event.portal,
    ua_summary: summarizeUserAgent(event.headers.get('user-agent'), event.deviceHint),
    ip_hint: ipHint(event.headers),
  });
  if (error) console.error('[device] block event not recorded', error.message);
}

export type DeviceCheck =
  | { allowed: true; mode: DeviceLockMode; deviceId: string | null; key: string | null }
  | { allowed: false; error: string };

type DeviceRow = { id: string; kind: string; profile_id: string | null; key_hash: string; revoked_at: string | null; ua_summary: string | null };
const DEVICE_COLUMNS = 'id, kind, profile_id, key_hash, revoked_at, ua_summary';

/**
 * May this browser sign this person in? Binds the person's first device. Order matters: a shared tablet is allowed first
 * (and is never bound as anyone's personal device; the owner door is refused there in every mode), then the person's own device.
 *   off, or this person's lock switched off -> allowed (the first device is still bound, for information)
 *   audit -> a would-be block is logged and allowed
 *   enforce -> blocked and logged
 * The dealer door ignores all of this: see checkDealerDevice.
 */
/** Only upgrade stored ua_summary when a richer display hint arrives (or previous summary lacked OS/PWA detail). */
function nextUaSummary(existing: string | null | undefined, rawUa: string | null, deviceHint?: string | null): string | null {
  const candidate = summarizeUserAgent(rawUa, deviceHint);
  if (!candidate || candidate === existing) return null;
  const hinted = sanitizeDeviceHint(deviceHint);
  if (hinted) return candidate;
  // Without a client hint, only replace empty or clearly vague legacy entries.
  if (!existing || existing === 'Unknown device') return candidate;
  const prev = parseDeviceInfo(existing);
  const curr = parseDeviceInfo(candidate);
  if (prev.formFactor === 'unknown' && curr.formFactor !== 'unknown') return candidate;
  return null;
}

export async function checkAndBindDevice(input: {
  profileId: string;
  employeeCode: string;
  portal: Portal;
  cookieValue: string | null;
  headers: Headers;
  /** Optional display-only summary captured on the client (UA-CH, iPadOS touch, PWA standalone). */
  deviceHint?: string | null;
}): Promise<DeviceCheck> {
  const { profileId, employeeCode, portal, headers, deviceHint } = input;
  if (portal === 'dealer') return checkDealerDevice(input);
  const admin = createAdminClient();
  let mode: DeviceLockMode;
  try {
    mode = await readLockMode(admin);
  } catch (e) {
    console.error('[device] lock mode unreadable', e);
    return { allowed: false, error: CHECK_FAILED };
  }

  try {
    const cookie = parseDeviceKey(input.cookieValue);
    const ok = <T>(res: { data: T; error: { message: string } | null }): T => {
      if (res.error) throw new Error(res.error.message);
      return res.data;
    };
    const mineQuery = () =>
      admin.from('staff_devices').select(DEVICE_COLUMNS).eq('profile_id', profileId).eq('kind', 'personal').is('revoked_at', null).maybeSingle();

    const [byKey, own, settings] = await Promise.all([
      cookie ? admin.from('staff_devices').select(DEVICE_COLUMNS).eq('key_hash', hashDeviceKey(cookie)).maybeSingle() : null,
      mineQuery(),
      admin.from('staff_device_settings').select('lock_enabled').eq('profile_id', profileId).maybeSingle(),
    ]);
    const row = (byKey ? ok(byKey) : null) as DeviceRow | null;
    let mine = ok(own) as DeviceRow | null;
    const lockOn = (ok(settings) as { lock_enabled: boolean } | null)?.lock_enabled ?? true;
    const live = !!row && !row.revoked_at;
    const now = new Date().toISOString();

    const allow = async (deviceId: string | null, key: string | null, currentSummary?: string | null): Promise<DeviceCheck> => {
      if (deviceId) {
        const upgraded = nextUaSummary(currentSummary, headers.get('user-agent'), deviceHint);
        await admin.from('staff_devices').update({ last_seen_at: now, ...(upgraded ? { ua_summary: upgraded } : {}) }).eq('id', deviceId);
      }
      return { allowed: true, mode, deviceId, key };
    };

    if (live && row.kind === 'shared') {
      // The owner never signs in on a floor tablet, whatever the lock mode or their own lock switch say.
      if (portal === 'owner') return { allowed: false, error: OWNER_ON_TABLET_ERROR };
      return allow(row.id, cookie, row.ua_summary);
    }
    if (live && mine && row.id === mine.id) return allow(mine.id, cookie, mine.ua_summary);

    // First device. A key that is somebody else's live device cannot be taken over; a revoked one is replaced by a new key.
    if (!mine && !live) {
      const key = cookie && !row ? cookie : mintDeviceKey();
      const { error } = await admin.from('staff_devices').insert({
        kind: 'personal',
        profile_id: profileId,
        key_hash: hashDeviceKey(key),
        ua_summary: summarizeUserAgent(headers.get('user-agent'), deviceHint),
        last_seen_at: now,
        created_by: profileId,
      });
      // 23505 = another sign-in bound a device at the same moment (one live personal device per person): re-read it.
      if (error && error.code !== '23505') throw new Error(error.message);
      // The key goes to the browser as soon as the row holds its hash. A sign-in that fails after this point (passkey session
      // not minted, session not registered) must not leave the person bound to a key their own browser never received.
      if (!error) await setDeviceCookie(key);
      mine = ok(await mineQuery()) as DeviceRow | null;
      if (mine && mine.key_hash === hashDeviceKey(key)) return { allowed: true, mode, deviceId: mine.id, key };
    }

    if (mode === 'off' || !lockOn || deviceLockDevBypass()) return { allowed: true, mode, deviceId: null, key: cookie };

    const reason: BlockReason = !cookie ? 'no_key' : row?.kind === 'shared' ? 'shared_not_allowed' : 'other_device';
    await logBlock({ profileId, employeeCode, reason, portal, headers, deviceHint });
    if (mode === 'audit') return { allowed: true, mode, deviceId: null, key: cookie };
    return { allowed: false, error: portal === 'owner' ? OWNER_BLOCKED_ERROR : DEVICE_BLOCKED_ERROR };
  } catch (e) {
    console.error('[device] check failed', e);
    // Off means off: a broken or not-yet-created device table never stops the showroom signing in.
    return mode === 'off' ? { allowed: true, mode, deviceId: null, key: null } : { allowed: false, error: CHECK_FAILED };
  }
}

async function liveDealerDevice(profileId: string): Promise<DeviceRow | null> {
  const { data, error } = await createAdminClient()
    .from('staff_devices')
    .select(DEVICE_COLUMNS)
    .eq('profile_id', profileId)
    .eq('kind', 'dealer')
    .is('revoked_at', null)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data as DeviceRow | null;
}

/** Is this browser the dealer login's registered phone? Reads only; false when it cannot tell. */
export async function isDealerDevice(profileId: string): Promise<boolean> {
  try {
    const key = await readDeviceKey();
    const mine = key ? await liveDealerDevice(profileId) : null;
    return !!mine && mine.key_hash === hashDeviceKey(key!);
  } catch (e) {
    console.error('[device] dealer check failed', e);
    return false;
  }
}

/**
 * Dealers are always locked, whatever the staff mode, the per-person switch or the development bypass say, and never on a
 * shared tablet. A password sign-in never binds a phone: only registering or a re-install code does (030).
 */
async function checkDealerDevice(input: { profileId: string; employeeCode: string; cookieValue: string | null; headers: Headers; deviceHint?: string | null }): Promise<DeviceCheck> {
  try {
    const cookie = parseDeviceKey(input.cookieValue);
    const mine = await liveDealerDevice(input.profileId);
    if (cookie && mine && mine.key_hash === hashDeviceKey(cookie)) {
      const upgraded = nextUaSummary(mine.ua_summary, input.headers.get('user-agent'), input.deviceHint);
      await createAdminClient()
        .from('staff_devices')
        .update({ last_seen_at: new Date().toISOString(), ...(upgraded ? { ua_summary: upgraded } : {}) })
        .eq('id', mine.id);
      return { allowed: true, mode: 'enforce', deviceId: mine.id, key: cookie };
    }
    await logBlock({ profileId: input.profileId, employeeCode: input.employeeCode, reason: cookie ? 'other_device' : 'no_key', portal: 'dealer', headers: input.headers, deviceHint: input.deviceHint });
    return { allowed: false, error: DEALER_BLOCKED_ERROR };
  } catch (e) {
    console.error('[device] dealer check failed', e);
    return { allowed: false, error: CHECK_FAILED };
  }
}

/** Record that this Supabase session came through the app's sign-in. RLS trusts only these while the lock is enforced. */
export async function registerSession(sessionId: string, profileId: string, deviceId: string | null): Promise<boolean> {
  const { error } = await createAdminClient()
    .from('auth_device_sessions')
    .upsert({ session_id: sessionId, profile_id: profileId, device_id: deviceId, last_seen_at: new Date().toISOString() }, { onConflict: 'session_id' });
  if (error) console.error('[device] session not registered', error.message);
  return !error;
}

/**
 * After an allowed check and a successful Supabase sign-in: register the session and re-issue the device cookie.
 * False = the session must not be used. Since 034 the database trusts ONLY registered sessions in every lock mode
 * (app.session_ok), so an unregistered one could read nothing anyway.
 */
export async function admitSession(check: Extract<DeviceCheck, { allowed: true }>, accessToken: string, profileId: string): Promise<boolean> {
  const sessionId = sessionIdOf(accessToken);
  const registered = sessionId ? await registerSession(sessionId, profileId, check.deviceId) : false;
  if (!registered) return false;
  if (check.key) await setDeviceCookie(check.key);
  return true;
}

export async function deleteSession(sessionId: string): Promise<void> {
  const { error } = await createAdminClient().from('auth_device_sessions').delete().eq('session_id', sessionId);
  if (error) console.error('[device] session not removed', error.message);
}

/** Sign-out and lock: drop this session's row (the device stays bound). getUser() proves the token before it is believed. */
export async function endDeviceSession(supabase: Awaited<ReturnType<typeof createClient>>): Promise<void> {
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return;
  const {
    data: { session },
  } = await supabase.auth.getSession();
  const sessionId = sessionIdOf(session?.access_token);
  if (sessionId) await deleteSession(sessionId);
}

/**
 * Is this request's device cookie the one the caller's registered session sits on? Checked before the owner switches to
 * Enforce (the database cannot see the cookie), so the switch can never lock out the browser it is made from.
 */
export async function sessionMatchesCookie(sessionId: string, profileId: string, key: string | null): Promise<boolean> {
  const admin = createAdminClient();
  const [session, settings] = await Promise.all([
    admin.from('auth_device_sessions').select('device_id').eq('session_id', sessionId).eq('profile_id', profileId).maybeSingle(),
    admin.from('staff_device_settings').select('lock_enabled').eq('profile_id', profileId).maybeSingle(),
  ]);
  if (!session.data) return false;
  if (settings.data?.lock_enabled === false) return true;
  if (!session.data.device_id || !key) return false;
  const { data: device } = await admin.from('staff_devices').select(DEVICE_COLUMNS).eq('id', session.data.device_id).maybeSingle();
  return !!device && !device.revoked_at && device.key_hash === hashDeviceKey(key) && (device.kind === 'shared' || device.profile_id === profileId);
}
