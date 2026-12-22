import 'server-only';
import { randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { DEALER_CODE_RE, dealerEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { clearFailures } from '@/lib/auth/attempts';
import { hashDeviceKey, mintDeviceKey } from '@/lib/device/device-key';
import { isDealerDevice, readDeviceKey, setDeviceCookie } from '@/lib/device/lock';
import { summarizeUserAgent } from '@/lib/device/ua';
import { hashInviteCode, hashInviteToken } from './invites';
import type { InviteKind } from './shared';

/**
 * Everything a dealer does before they have a session. All of it runs with the service role, so each function proves what it
 * needs first: a live invite plus its token and mobile number, or the phone that was registered.
 */
export const dealerAttemptKey = (code: string) => `signin:D:${code}`;

export type InviteState = { state: 'open'; kind: InviteKind; firm: string; name: string } | { state: 'invalid' | 'used' | 'expired' | 'locked' };

export const INVITE_PROBLEM = {
  invalid: 'This invitation code is not recognised. Please confirm it with your INDFURN salesperson.',
  used: 'This invitation is no longer valid. Please request a new one from your INDFURN salesperson.',
  expired: 'This invitation has expired. Please request a new one from your INDFURN salesperson.',
  locked: 'This invitation has been closed for security. Please request a new one from your INDFURN salesperson.',
} as const;

/** What the form needs to know about a code. The mobile number is never returned: the person has to type it. */
export async function peekInvite(code: string): Promise<InviteState> {
  const { data, error } = await createAdminClient()
    .from('dealer_invites')
    .select('kind, firm_name, contact_name, failed_attempts, expires_at, used_at, revoked_at')
    .eq('code_hash', hashInviteCode(code))
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return { state: 'invalid' };
  if (data.failed_attempts >= 5) return { state: 'locked' };
  if (data.used_at || data.revoked_at) return { state: 'used' };
  if (new Date(data.expires_at).getTime() <= Date.now()) return { state: 'expired' };
  return { state: 'open', kind: data.kind as InviteKind, firm: data.firm_name ?? '', name: data.contact_name ?? '' };
}

/**
 * A used invite opened again on the very phone that redeemed it (a reload right after registering): that login's Dealer ID and
 * where it stands, so the confirmation is never lost. Anyone else, or an already activated login, gets null.
 */
export async function registeredOnThisPhone(code: string): Promise<{ kind: InviteKind; dealerCode: string; approved: boolean } | null> {
  const cookie = await readDeviceKey();
  if (!cookie) return null;
  const admin = createAdminClient();
  const { data: invite } = await admin.from('dealer_invites').select('kind, profile_id, used_at').eq('code_hash', hashInviteCode(code)).maybeSingle();
  if (!invite?.used_at || !invite.profile_id) return null;
  const { data: device } = await admin.from('staff_devices').select('kind, profile_id, revoked_at').eq('key_hash', hashDeviceKey(cookie)).maybeSingle();
  if (!device || device.kind !== 'dealer' || device.revoked_at || device.profile_id !== invite.profile_id) return null;
  const { data: profile } = await admin
    .from('profiles')
    .select('employee_code, is_active, approval_status, activated_at, dealer_orgs!profiles_dealer_org_id_fkey(status)')
    .eq('id', invite.profile_id)
    .maybeSingle();
  if (!profile?.is_active || profile.activated_at || !['PENDING', 'APPROVED'].includes(profile.approval_status)) return null;
  const org = profile.dealer_orgs as unknown as { status: string } | null;
  return { kind: invite.kind as InviteKind, dealerCode: profile.employee_code, approved: profile.approval_status === 'APPROVED' && org?.status === 'ACTIVE' };
}

export type Redeemed = { ok: true; kind: InviteKind; dealerCode: string; approved: boolean } | { ok: false; error: string };

const OTHER_ACCOUNT = 'This phone is already registered to another INDFURN account. Open the invitation on your own phone.';
const FAILED = 'Unable to complete the registration. Please try again.';

/** Redeem an invite on THIS browser: create (or re-open) the login and bind the phone to it. */
export async function redeemInvite(input: { code: string; token: string; mobile: string; firm: string; name: string; headers: Headers; deviceHint?: string | null }): Promise<Redeemed> {
  const admin = createAdminClient();
  const cookie = await readDeviceKey();
  const { data: device, error: deviceError } = cookie
    ? await admin.from('staff_devices').select('kind, profile_id, revoked_at').eq('key_hash', hashDeviceKey(cookie)).maybeSingle()
    : { data: null, error: null };
  if (deviceError) return { ok: false, error: FAILED };

  const tokenHash = hashInviteToken(input.code, input.token);
  const { data: check, error: checkError } = await admin.rpc('dealer_invite_check', { p_code_hash: hashInviteCode(input.code), p_token_hash: tokenHash, p_mobile: input.mobile });
  if (checkError) {
    console.error('[dealer] invite check', checkError.message);
    return { ok: false, error: FAILED };
  }
  const invite = check as { status: 'ok' | 'wrong' | 'invalid' | 'used' | 'expired' | 'locked'; left?: number; id: string; kind: InviteKind; profile_id: string | null };
  if (invite.status === 'wrong') {
    return { ok: false, error: `The verification code or mobile number does not match. ${invite.left} ${invite.left === 1 ? 'attempt' : 'attempts'} remaining.` };
  }
  if (invite.status !== 'ok') return { ok: false, error: INVITE_PROBLEM[invite.status] };

  // A phone already holding somebody's live registration is never taken over (a salesperson testing the link, say).
  const sameLogin = device?.kind === 'dealer' && device.profile_id === invite.profile_id;
  if (device && !device.revoked_at && !sameLogin) return { ok: false, error: OTHER_ACCOUNT };
  const key = cookie && (!device || sameLogin) ? cookie : mintDeviceKey();

  const register = (userId: string, dealerCode: string | null) =>
    admin.rpc('register_dealer_from_invite', {
      p_invite: invite.id,
      p_token_hash: tokenHash,
      p_user: userId,
      p_dealer_code: dealerCode,
      p_firm: input.firm,
      p_name: input.name,
      p_key_hash: hashDeviceKey(key),
      p_ua: summarizeUserAgent(input.headers.get('user-agent'), input.deviceHint),
    });

  let outcome;
  if (invite.kind === 'REINSTALL') {
    outcome = await register(invite.profile_id!, null);
  } else {
    // A new firm takes the next DL number; a team login takes its firm's next -S number (031).
    const { data: dealerCode, error: codeError } =
      invite.kind === 'STAFF' ? await admin.rpc('dealer_reserve_staff_code', { p_invite: invite.id }) : await admin.rpc('dealer_reserve_code');
    if (codeError || typeof dealerCode !== 'string') return { ok: false, error: FAILED };
    // Nobody knows this password: the dealer chooses their own on the activation screen.
    const { data: created, error: userError } = await admin.auth.admin.createUser({
      email: dealerEmail(dealerCode),
      password: `${randomBytes(32).toString('base64url')}a1`,
      email_confirm: true,
    });
    if (userError || !created.user) {
      console.error('[dealer] auth user', userError?.message);
      return { ok: false, error: FAILED };
    }
    outcome = await register(created.user.id, dealerCode);
    if (outcome.error) await admin.auth.admin.deleteUser(created.user.id);
  }
  if (outcome.error) {
    console.error('[dealer] registration', outcome.error.message);
    // P0001 = a message written for the person (see register_dealer_from_invite).
    return { ok: false, error: outcome.error.code === 'P0001' ? `${outcome.error.message}.` : FAILED };
  }

  const result = outcome.data as { dealer_code: string; org_status: string };
  await setDeviceCookie(key);
  await clearFailures(dealerAttemptKey(result.dealer_code));
  return { ok: true, kind: invite.kind, dealerCode: result.dealer_code, approved: result.org_status === 'ACTIVE' };
}

export type DealerStep = { step: 'password' } | { step: 'waiting' } | { step: 'activate'; userId: string; code: string; firm: string };

/**
 * What the dealer door shows for a Dealer ID. Anything other than "type your password" is said only to the phone registered
 * for that ID, so an ID typed anywhere else reveals nothing.
 */
export async function dealerStep(raw: string): Promise<DealerStep> {
  const password: DealerStep = { step: 'password' };
  const code = normalizeEmployeeCode(raw);
  if (!DEALER_CODE_RE.test(code)) return password;
  const { data } = await createAdminClient()
    .from('profiles')
    .select('id, role, is_active, approval_status, activated_at, dealer_orgs!profiles_dealer_org_id_fkey(status, shop_name)')
    .eq('employee_code', code)
    .in('role', ['dealer_owner', 'dealer_staff'])
    .maybeSingle();
  if (!data || !data.is_active || !(await isDealerDevice(data.id))) return password;
  const org = data.dealer_orgs as unknown as { status: string; shop_name: string } | null;
  if (data.approval_status === 'PENDING') return { step: 'waiting' };
  if (data.approval_status === 'APPROVED' && org?.status === 'ACTIVE' && !data.activated_at) return { step: 'activate', userId: data.id, code, firm: org.shop_name };
  return password;
}
