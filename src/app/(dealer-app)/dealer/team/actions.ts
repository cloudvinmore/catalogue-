'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizeDealer } from '@/lib/auth/session';
import { hashInviteCode, hashInviteToken, mintInviteCode, mintInviteToken } from '@/lib/dealer/invites';
import { MARKUP_LIMITS, MAX_SEATS, PRICE_POLICIES, type IssuedInvite } from '@/lib/dealer/shared';
import { createClient } from '@/lib/supabase/server';
import { requiredMobile } from '@/lib/validation/customer';
import type { ActionResult } from '@/lib/utils';

// The firm's own team. Every write is an RPC with the dealer's session: the database re-checks the firm, the seat cap and
// the price ceiling.

const FAILED = 'Could not save that. Try again.';

async function firmOwner(): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await authorizeDealer();
  if (!auth.ok) return auth;
  return auth.profile.role === 'dealer_owner' ? { ok: true } : { ok: false, error: 'Only the firm’s own login can manage the team.' };
}

/** Messages raised by the 031 functions are written for people; anything else stays in the server log. */
function dbError(error: { code?: string; message: string }): string {
  if (['42501', '22023', 'P0001', '23505'].includes(error.code ?? '')) return `${error.message}.`;
  console.error('[dealer team]', error.message);
  return FAILED;
}

async function write(fn: string, args: Record<string, unknown>): Promise<ActionResult> {
  const { error } = await (await createClient()).rpc(fn, args);
  revalidatePath('/dealer/team'); // also after a refusal: INDFURN may have changed it first
  return error ? { ok: false, error: dbError(error) } : { ok: true };
}

/** The code and token exist outside their hashes only in this result. */
function mint() {
  const code = mintInviteCode();
  const token = mintInviteToken();
  return { code, token, args: { p_code_hash: hashInviteCode(code), p_token_hash: hashInviteToken(code, token) } };
}

const Invite = z.object({ name: z.string().trim().min(2, 'Enter their name').max(100), mobile: requiredMobile });

export async function inviteTeamMember(input: z.input<typeof Invite>): Promise<ActionResult<Omit<IssuedInvite, 'firm'>>> {
  const auth = await firmOwner();
  if (!auth.ok) return auth;
  const parsed = Invite.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { code, token, args } = mint();
  const { data, error } = await (await createClient()).rpc('dealer_invite_staff', { ...args, p_name: parsed.data.name, p_mobile: parsed.data.mobile });
  revalidatePath('/dealer/team');
  if (error) return { ok: false, error: dbError(error) };
  return { ok: true, data: { code, token, expiresAt: data as string, mobile: parsed.data.mobile } };
}

/** Unbinds their phone and opens a re-install invite for the same login (a password alone never binds a phone). */
export async function resetTeamPhone(profileId: string): Promise<ActionResult<{ code: string; token: string; expiresAt: string }>> {
  const auth = await firmOwner();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(profileId);
  if (!id.success) return { ok: false, error: FAILED };
  const { code, token, args } = mint();
  const { data, error } = await (await createClient()).rpc('dealer_reset_staff_device', { ...args, p_profile: id.data });
  revalidatePath('/dealer/team');
  if (error) return { ok: false, error: dbError(error) };
  return { ok: true, data: { code, token, expiresAt: data as string } };
}

export async function decideTeamMember(profileId: string, approve: boolean): Promise<ActionResult> {
  const auth = await firmOwner();
  if (!auth.ok) return auth;
  const parsed = z.object({ id: z.uuid(), approve: z.boolean() }).safeParse({ id: profileId, approve });
  if (!parsed.success) return { ok: false, error: FAILED };
  return write('dealer_decide_staff', { p_profile: parsed.data.id, p_approve: parsed.data.approve });
}

export async function setTeamMemberActive(profileId: string, active: boolean): Promise<ActionResult> {
  const auth = await firmOwner();
  if (!auth.ok) return auth;
  const parsed = z.object({ id: z.uuid(), active: z.boolean() }).safeParse({ id: profileId, active });
  if (!parsed.success) return { ok: false, error: FAILED };
  return write('dealer_set_staff_active', { p_profile: parsed.data.id, p_active: parsed.data.active });
}

const markupRange = `The markup is ${MARKUP_LIMITS.min} to ${MARKUP_LIMITS.max} per cent`;
const Pricing = z
  .object({
    id: z.uuid(),
    policy: z.enum(PRICE_POLICIES),
    markup: z.number().min(MARKUP_LIMITS.min, markupRange).max(MARKUP_LIMITS.max, markupRange).nullable(),
  })
  .refine((v) => v.policy !== 'MARKUP' || v.markup != null, { message: markupRange });

export async function setTeamMemberPricing(input: z.input<typeof Pricing>): Promise<ActionResult> {
  const auth = await firmOwner();
  if (!auth.ok) return auth;
  const parsed = Pricing.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { id, policy, markup } = parsed.data;
  return write('dealer_set_staff_pricing', { p_profile: id, p_policy: policy, p_markup: policy === 'MARKUP' ? markup : null });
}

export async function requestTeamSeats(seats: number): Promise<ActionResult> {
  const auth = await firmOwner();
  if (!auth.ok) return auth;
  const parsed = z.number().int().min(1).max(MAX_SEATS).safeParse(seats);
  if (!parsed.success) return { ok: false, error: `Ask for up to ${MAX_SEATS} team logins.` };
  return write('dealer_request_seats', { p_seats: parsed.data });
}
