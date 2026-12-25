'use server';

// Actions a dealer uses BEFORE signing in. They are public by nature, so each one validates with Zod, is rate limited, and the
// work behind it (src/lib/dealer/registration.ts) proves an invite + token + mobile, or the registered phone.
import { revalidatePath } from 'next/cache';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase/admin';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { signInKey } from '@/lib/auth/attempts';
import { passwordSignIn, type SignInProfile } from '@/lib/auth/password-sign-in';
import { DEALER_CODE_RE, dealerEmail, normalizeEmployeeCode } from '@/lib/auth/employee';
import { formatAuthPasswordError } from '@/lib/auth/password-strength';
import { readSession } from '@/lib/auth/session';
import { deactivateVisit } from '@/lib/customer-session';
import { clearPresentMode } from '@/lib/present';
import { requiredMobile } from '@/lib/validation/customer';
import { newPasswordSchema } from '@/lib/validation/password';
import { INVITE_PROBLEM, dealerStep, peekInvite, redeemInvite, type InviteState } from '@/lib/dealer/registration';
import { AGREEMENT_CHANGED, agreementHash, recordAcceptance } from '@/lib/dealer/legal-record';
import { INVITE_CODE_LENGTH, INVITE_TOKEN_LENGTH, normalizeInviteValue, type InviteKind } from '@/lib/dealer/shared';
import type { ActionResult } from '@/lib/utils';

const SIGN_IN_ERROR = 'Partner ID or password is incorrect.';
const SIGNED_IN = 'Someone is already signed in on this phone. Sign out first, then open the invitation again.';

const inviteValue = (length: number, message: string) =>
  z
    .string()
    .max(40)
    .transform((v) => normalizeInviteValue(v, length) ?? '')
    .pipe(z.string().length(length, message));
const InviteCode = inviteValue(INVITE_CODE_LENGTH, `The invitation code has ${INVITE_CODE_LENGTH} letters and numbers`);
const DealerCode = z.string().max(20).transform(normalizeEmployeeCode).pipe(z.string().regex(DEALER_CODE_RE, 'Enter your Partner ID, for example DL1001'));

/** Per address, across lookups and redemptions: codes cannot be guessed in bulk. */
async function inviteLimit(): Promise<string | null> {
  const limit = rateLimit(`dealer-invite:${clientIp(await headers())}`, 20, 10 * 60_000);
  return limit.ok ? null : `Too many attempts. Please try again in ${Math.ceil(limit.retryAfterSec / 60)} min.`;
}

export async function lookupInvite(code: string): Promise<ActionResult<Extract<InviteState, { state: 'open' }> & { code: string }>> {
  const limited = await inviteLimit();
  if (limited) return { ok: false, error: limited };
  const parsed = InviteCode.safeParse(code);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const invite = await peekInvite(parsed.data);
  if (invite.state !== 'open') return { ok: false, error: INVITE_PROBLEM[invite.state] };
  return { ok: true, data: { ...invite, code: parsed.data } };
}

const Registration = z.object({
  code: InviteCode,
  token: inviteValue(INVITE_TOKEN_LENGTH, `The verification code has ${INVITE_TOKEN_LENGTH} letters and numbers`),
  mobile: requiredMobile,
  firm: z.string().trim().max(120),
  name: z.string().trim().max(80),
  deviceHint: z.string().max(120).optional(),
});

export type Registered = { dealerCode: string; kind: InviteKind; approved: boolean };

export async function registerFromInvite(input: z.input<typeof Registration>): Promise<ActionResult<Registered>> {
  const limited = await inviteLimit();
  if (limited) return { ok: false, error: limited };
  const parsed = Registration.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  if ((await readSession()).profile) return { ok: false, error: SIGNED_IN };

  const invite = await peekInvite(parsed.data.code);
  if (invite.state !== 'open') return { ok: false, error: INVITE_PROBLEM[invite.state] };
  if (invite.kind === 'OWNER' && (parsed.data.firm.length < 2 || parsed.data.name.length < 2)) {
    return { ok: false, error: 'Enter your firm name and your name.' };
  }
  if (invite.kind === 'STAFF' && parsed.data.name.length < 2) return { ok: false, error: 'Enter your name.' };
  const result = await redeemInvite({ ...parsed.data, headers: await headers(), deviceHint: parsed.data.deviceHint });
  if (!result.ok) return { ok: false, error: result.error };
  // Staff see the waiting partner at once: this also drops the cached Pending count.
  revalidatePath('/', 'layout');
  return { ok: true, data: { dealerCode: result.dealerCode, kind: result.kind, approved: result.approved } };
}

/** The first step of the dealer door: what to show for this Dealer ID. */
export async function dealerContinue(code: string): Promise<ActionResult<{ code: string; step: 'password' | 'waiting' | 'activate' }>> {
  const limited = await inviteLimit();
  if (limited) return { ok: false, error: limited };
  const parsed = DealerCode.safeParse(code);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return { ok: true, data: { code: parsed.data, step: (await dealerStep(parsed.data)).step } };
}

export type DealerSignInState = { error?: string };

async function firmIsActive(profile: SignInProfile): Promise<boolean> {
  if (!profile.dealer_org_id) return false;
  const { data } = await createAdminClient().from('dealer_orgs').select('status').eq('id', profile.dealer_org_id).maybeSingle();
  return data?.status === 'ACTIVE';
}

const dealerPassword = (code: string, password: string, deviceHint: string | undefined, accept: (p: SignInProfile) => Promise<boolean>) =>
  passwordSignIn({ code, email: dealerEmail(code), password, portal: 'dealer', attemptKey: signInKey(`D:${code}`), genericError: SIGN_IN_ERROR, deviceHint, accept });

export async function dealerSignIn(_prev: DealerSignInState, formData: FormData): Promise<DealerSignInState> {
  const parsed = z
    .object({ code: DealerCode, password: z.string().min(1).max(200), device_hint: z.string().max(120).optional() })
    .safeParse({
      code: formData.get('code') ?? '',
      password: formData.get('password') ?? '',
      device_hint: typeof formData.get('device_hint') === 'string' ? formData.get('device_hint') : undefined,
    });
  if (!parsed.success) return { error: SIGN_IN_ERROR };
  const { code, password, device_hint } = parsed.data;
  // An account sent back to activation (new phone) has no usable password until it activates again.
  const result = await dealerPassword(code, password, device_hint, async (profile) => {
    if (!(await firmIsActive(profile))) return false;
    const { data } = await createAdminClient().from('profiles').select('activated_at').eq('employee_code', code).maybeSingle();
    return Boolean(data?.activated_at);
  });
  if (!result.ok) return { error: result.error };
  await deactivateVisit();
  await clearPresentMode();
  redirect('/dealer');
}

export type ActivateState = { error?: string; field?: 'password' | 'confirm' | 'accept'; done?: boolean };

/** First sign-in after approval: accept the terms and choose a password, on the registered phone only. */
export async function activateDealer(_prev: ActivateState, formData: FormData): Promise<ActivateState> {
  const code = DealerCode.safeParse(formData.get('code') ?? '');
  if (!code.success) return { error: SIGN_IN_ERROR };
  if (formData.get('accept') !== 'on') return { field: 'accept', error: 'Select the box to accept the terms.' };
  const passwords = newPasswordSchema.safeParse({ password: formData.get('password') ?? '', confirm: formData.get('confirm') ?? '' });
  if (!passwords.success) {
    const issue = passwords.error.issues[0];
    return { field: issue.path[0] === 'confirm' ? 'confirm' : 'password', error: issue.message };
  }
  const limited = await inviteLimit();
  if (limited) return { error: limited };

  // Re-proved now, not taken from the page: approved, firm active, not yet activated, and this is the registered phone.
  const step = await dealerStep(code.data);
  if (step.step !== 'activate') redirect('/dealer/login');
  // Before the password is saved: an outdated screen must not activate the account.
  if (formData.get('documentHash') !== agreementHash(step.code)) return { error: AGREEMENT_CHANGED };
  const { error } = await createAdminClient().auth.admin.updateUserById(step.userId, { password: passwords.data.password });
  if (error) {
    return { field: 'password', error: formatAuthPasswordError(error, 'self', 'dealer-activate') };
  }
  const deviceHint = typeof formData.get('device_hint') === 'string' ? (formData.get('device_hint') as string).slice(0, 120) : undefined;
  const result = await dealerPassword(step.code, passwords.data.password, deviceHint, firmIsActive);
  if (!result.ok) return { error: result.error };
  await deactivateVisit();
  await clearPresentMode();
  // If this fails the terms screen asks again after the redirect, and records both.
  await recordAcceptance(result.supabase, step.code);
  // No redirect: the screen confirms the activation first, then opens the portal (ActivateFlow).
  return { done: true };
}
