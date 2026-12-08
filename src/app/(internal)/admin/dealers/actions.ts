'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { authorize, authorizePermission } from '@/lib/auth/session';
import { canApproveDealers } from '@/lib/auth/permissions';
import { hashInviteCode, hashInviteToken, mintInviteCode, mintInviteToken } from '@/lib/dealer/invites';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { requiredMobile } from '@/lib/validation/customer';
import { isB2B, type Segment } from '@/lib/customer-shared';
import type { Brand } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';

// Every write is an RPC with the person's own session: the database re-checks who may do it.

const FAILED = 'Could not save that. Try again.';
const NOT_ALLOWED = 'You cannot manage dealers.';
const brand = z.enum(DEALER_BRANDS.map((b) => b.value) as [Brand, ...Brand[]]);

type Issued = { code: string; token: string; expiresAt: string };

/** Messages raised by the 030 functions are written for people; anything else stays in the server log. */
function dbError(error: { code?: string; message: string }): string {
  if (error.code === 'PGRST202') return 'The dealer tables are not set up yet. Run supabase/migrations/030_dealer_onboarding.sql in the Supabase SQL Editor.';
  if (['42501', '22023', 'P0001', '23505'].includes(error.code ?? '')) return `${error.message}.`;
  console.error('[dealers]', error.message);
  return FAILED;
}

async function approver(): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  return canApproveDealers(auth.profile) ? { ok: true } : { ok: false, error: NOT_ALLOWED };
}

async function issue(args: Record<string, unknown>): Promise<ActionResult<Issued>> {
  const code = mintInviteCode();
  const token = mintInviteToken();
  const { data, error } = await (await createClient()).rpc('create_dealer_invite', {
    ...args,
    p_code_hash: hashInviteCode(code),
    p_token_hash: hashInviteToken(code, token),
  });
  if (error) return { ok: false, error: dbError(error) };
  // The only time the code and token exist outside their hashes.
  return { ok: true, data: { code, token, expiresAt: data as string } };
}

const NewInvite = z.object({
  firm: z.string().trim().min(2, 'Enter the firm name').max(120),
  name: z.string().trim().min(2, 'Enter the contact name').max(100),
  mobile: requiredMobile,
  customerId: z.uuid().nullish(),
});

/** Invite a new dealer: anyone who handles customers. From a customer page the suggested brands come from that customer. */
export async function createDealerInvite(input: z.input<typeof NewInvite>): Promise<ActionResult<Issued & { mobile: string; firm: string }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = NewInvite.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { firm, name, mobile, customerId } = parsed.data;

  let brands: Brand[] = [];
  if (customerId) {
    const { data } = await (await createClient()).from('customers').select('segment, default_brand_view').eq('id', customerId).maybeSingle();
    if (!data || !isB2B(data.segment as Segment)) return { ok: false, error: 'Only B2B customers can be invited as dealers.' };
    const view = data.default_brand_view;
    brands = view === 'WESTLA' || view === 'WONDERWOOD' ? [view, 'GENERAL'] : DEALER_BRANDS.map((b) => b.value);
  }
  const result = await issue({ p_kind: 'OWNER', p_firm: firm, p_name: name, p_mobile: mobile, p_brands: brands, p_customer: customerId ?? null });
  return result.ok ? { ok: true, data: { ...result.data, mobile, firm } } : result;
}

export async function createReinstallCode(profileId: string): Promise<ActionResult<Issued>> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(profileId);
  if (!id.success) return { ok: false, error: FAILED };
  return issue({ p_kind: 'REINSTALL', p_profile: id.data });
}

async function write(fn: string, args: Record<string, unknown>): Promise<ActionResult> {
  const { error } = await (await createClient()).rpc(fn, args);
  revalidatePath('/admin/dealers'); // also after a refusal: someone else may have decided it first
  return error ? { ok: false, error: dbError(error) } : { ok: true };
}

const Decision = z.discriminatedUnion('approve', [
  z.object({
    approve: z.literal(true),
    orgId: z.uuid(),
    brands: z.array(brand).min(1, 'Choose at least one brand'),
    salespersonId: z.uuid('Choose an INDFURN salesperson'),
    seats: z.number().int().min(0, 'Team seats are 0 to 20').max(20, 'Team seats are 0 to 20'),
  }),
  z.object({ approve: z.literal(false), orgId: z.uuid() }),
]);

export async function decideDealer(input: z.input<typeof Decision>): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const parsed = Decision.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  return write(
    'admin_decide_dealer',
    d.approve ? { p_org: d.orgId, p_approve: true, p_brands: d.brands, p_salesperson: d.salespersonId, p_seats: d.seats } : { p_org: d.orgId, p_approve: false },
  );
}

const StatusChange = z.object({ orgId: z.uuid(), status: z.enum(['ACTIVE', 'SUSPENDED', 'REVOKED']) });

export async function setDealerStatus(orgId: string, status: string): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const parsed = StatusChange.safeParse({ orgId, status });
  if (!parsed.success) return { ok: false, error: FAILED };
  return write('admin_set_dealer_status', { p_org: parsed.data.orgId, p_status: parsed.data.status });
}

export async function resetDealerDevice(profileId: string): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(profileId);
  if (!id.success) return { ok: false, error: FAILED };
  return write('admin_reset_dealer_device', { p_profile: id.data });
}
