'use server';

import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';
import { createClient } from '@/lib/supabase/server';
import { authorize, authorizePermission } from '@/lib/auth/session';
import { canApproveDealers, canInviteDealers, canSelfApproveDealers, mustPickDealerSalesperson } from '@/lib/auth/permissions';
import { loadCatalogueAccessIndex } from '@/lib/dealer/access-index';
import { catalogueAccessInput, type CatalogueIndex } from '@/lib/dealer/catalogue-access';
import { getCustomerDealerState } from '@/lib/dealer/customer-link';
import { hashInviteCode, hashInviteToken, mintInviteCode, mintInviteToken } from '@/lib/dealer/invites';
import { DEALER_BRANDS, DEALER_STATUS_LABEL, MARKUP_LIMITS, MAX_SEATS, PRICE_POLICIES, suggestedDealerBrands, type DealerOverview, type OwnPendingDealer, type TracedAccount } from '@/lib/dealer/shared';
import { dealerTraceCode, parseRefCode, staffTraceCode } from '@/lib/dealer/trace-code';
import { matchRefProducts, traceKey } from '@/lib/dealer/trace-products';
import { notifyDealerApproved } from '@/lib/notifications/dealers';
import { requiredMobile } from '@/lib/validation/customer';
import { isB2B, type Segment } from '@/lib/customer-shared';
import { INTERNAL_ROLES, RETIRED_ROLES, ROLE_LABEL, type Brand, type SessionProfile, type UserRole } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';

// Every write is an RPC with the person's own session: the database re-checks who may do it.

const FAILED = 'Could not save that. Try again.';
const NOT_ALLOWED = 'You cannot manage dealers.';
const brand = z.enum(DEALER_BRANDS.map((b) => b.value) as [Brand, ...Brand[]]);

type Issued = { code: string; token: string; expiresAt: string };

/** Messages raised by the 030 / 031 / 055 functions are written for people; anything else stays in the server log. */
function dbError(error: { code?: string; message: string }): string {
  if (error.code === 'PGRST202') return 'This is not set up in the database yet. Run the latest dealer migrations (030, 031, 038, then 055) in the Supabase SQL Editor.';
  if (['42501', '22023', 'P0001', '23505'].includes(error.code ?? '')) return `${error.message}.`;
  console.error('[dealers]', error.message);
  return FAILED;
}

async function approver(): Promise<{ ok: true; profile: SessionProfile } | { ok: false; error: string }> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  return canApproveDealers(auth.profile) ? { ok: true, profile: auth.profile } : { ok: false, error: NOT_ALLOWED };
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
  /** From a customer page: the brands ticked on the sheet. Left out, they come from that customer. */
  brands: z.array(brand).min(1, 'Choose at least one brand').optional(),
  /** From a customer page: keep the typed firm name on a customer who has none yet. */
  saveFirm: z.boolean().optional(),
  /** The Sales Staff member who will look after the dealer. Required from the owner and managers (049). */
  salespersonId: z.uuid('Choose the assigned salesperson').nullish(),
});

/**
 * Invite a new dealer: the owner, managers and salespeople who handle customers. With `customerId` the invite is tied to
 * that B2B customer. The database stamps the inviter as `created_by` (030), which is what puts the registration in a
 * salesperson's own Pending list (043). The firm's salesperson is stored on the invite (049): the one the owner or
 * manager picked, or the inviting salesperson. Never a manager or the owner.
 */
export async function createDealerInvite(input: z.input<typeof NewInvite>): Promise<ActionResult<Issued & { mobile: string; firm: string }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return { ok: false, error: auth.error };
  if (!canInviteDealers(auth.profile)) return { ok: false, error: 'You cannot invite dealers.' };
  const parsed = NewInvite.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { firm, name, mobile, customerId, saveFirm } = parsed.data;
  // Left out for a salesperson: the database names them.
  const salespersonId = mustPickDealerSalesperson(auth.profile) ? parsed.data.salespersonId : null;
  if (mustPickDealerSalesperson(auth.profile) && !salespersonId) return { ok: false, error: 'Choose the assigned salesperson.' };

  const supabase = await createClient();
  let brands: Brand[] = [];
  let firmMissing = false;
  if (customerId) {
    const { data } = await supabase.from('customers').select('segment, default_brand_view, business_name').eq('id', customerId).maybeSingle();
    if (!data || !isB2B(data.segment as Segment)) return { ok: false, error: 'Only B2B customers can be invited as dealers.' };
    const state = await getCustomerDealerState(auth.profile, customerId);
    if (state.kind === 'linked') return { ok: false, error: `This customer already has a dealer account (${state.code}).` };
    brands = parsed.data.brands ?? suggestedDealerBrands(data.default_brand_view);
    firmMissing = !data.business_name?.trim();
  }
  const result = await issue({ p_kind: 'OWNER', p_firm: firm, p_name: name, p_mobile: mobile, p_brands: brands, p_customer: customerId ?? null, ...(salespersonId ? { p_salesperson_id: salespersonId } : {}) });
  if (!result.ok) return result;

  // After the invite exists, and never in its way: a failed save must not cost the one view of the code.
  if (customerId && saveFirm && firmMissing) {
    const { error } = await supabase.from('customers').update({ business_name: firm }).eq('id', customerId).or('business_name.is.null,business_name.eq.');
    if (error) console.error('[dealers] firm name not saved', error.message);
  }
  return { ok: true, data: { ...result.data, mobile, firm } };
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
  // The whole shell, so Pending and its badge follow. Also after a refusal: someone else may have decided it first.
  revalidatePath('/', 'layout');
  return error ? { ok: false, error: dbError(error) } : { ok: true };
}

/** Tells a login just approved. Which login and which Partner ID come from the database, read with the approver's session. */
async function alertApproved(pick: (overview: DealerOverview) => { id: string; partnerId: string } | null) {
  const supabase = await createClient();
  after(async () => {
    const { data, error } = await supabase.rpc('admin_list_dealers');
    if (error) return console.error('[notify] dealer approval', error.message);
    const login = pick(data as DealerOverview);
    if (login) await notifyDealerApproved(login.id, login.partnerId);
  });
}

const markupRange = `The markup is ${MARKUP_LIMITS.min} to ${MARKUP_LIMITS.max} per cent`;
const pricing = z
  .object({ policy: z.enum(PRICE_POLICIES), markup: z.number().min(MARKUP_LIMITS.min, markupRange).max(MARKUP_LIMITS.max, markupRange).nullable() })
  .refine((v) => v.policy !== 'MARKUP' || v.markup != null, { message: markupRange });

const pricingArgs = (orgId: string, p: z.infer<typeof pricing>) => ({ p_org: orgId, p_policy: p.policy, p_markup: p.policy === 'MARKUP' ? p.markup : null });

const Decision = z.discriminatedUnion('approve', [
  z.object({
    approve: z.literal(true),
    orgId: z.uuid(),
    brands: z.array(brand).min(1, 'Choose at least one brand'),
    salespersonId: z.uuid('Choose the assigned salesperson'),
    seats: z.number().int().min(0, 'Team seats are 0 to 20').max(MAX_SEATS, 'Team seats are 0 to 20'),
    /** Left out when the price option is not this person's to change (a manager, and the firm already has dealer price). */
    pricing: pricing.optional(),
    /** Left out when catalogue access stays at defaults or unchanged. */
    access: catalogueAccessInput.optional(),
  }),
  z.object({ approve: z.literal(false), orgId: z.uuid() }),
]);

export async function decideDealer(input: z.input<typeof Decision>): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const parsed = Decision.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const d = parsed.data;
  // Catalogue access runs first (before approval) so a refused rule stops the approval.
  if (d.approve && d.access) {
    const setAccess = await write('admin_set_dealer_catalogue_access', { p_org: d.orgId, p_access: d.access });
    if (!setAccess.ok) return setAccess;
  }
  // Pricing commits atomically inside admin_decide_dealer (migration 043/049), which calls admin_set_dealer_pricing.
  const result = await write(
    'admin_decide_dealer',
    d.approve
      ? {
          p_org: d.orgId,
          p_approve: true,
          p_brands: d.brands,
          p_salesperson: d.salespersonId,
          p_seats: d.seats,
          ...(d.pricing ? { p_pricing_policy: d.pricing.policy, p_markup: d.pricing.policy === 'MARKUP' ? d.pricing.markup : null } : {}),
        }
      : { p_org: d.orgId, p_approve: false },
  );
  if (result.ok && d.approve) {
    await alertApproved((o) => {
      const firm = o.dealers.find((f) => f.id === d.orgId);
      return firm?.owner ? { id: firm.owner.id, partnerId: firm.dealer_code } : null;
    });
  }
  return result;
}

const OwnApproval = z.object({ orgId: z.uuid(), brands: z.array(brand).min(1, 'Choose at least one brand') });

/**
 * A salesperson approving a dealer they invited (043). The price option is not an input: it is always MRP, and the
 * database refuses anything else, another person's dealer, and every approval while the owner's switch is off.
 */
export async function approveOwnDealer(input: z.input<typeof OwnApproval>): Promise<ActionResult> {
  const auth = await authorize(['sales_staff']);
  if (!auth.ok) return auth;
  if (!canSelfApproveDealers(auth.profile)) return { ok: false, error: NOT_ALLOWED };
  const parsed = OwnApproval.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { orgId, brands } = parsed.data;

  // Read before the approval: it leaves the waiting list the moment it succeeds.
  const { data } = await (await createClient()).rpc('sales_list_my_pending_dealers');
  const waiting = ((data ?? []) as OwnPendingDealer[]).find((d) => d.id === orgId);

  const result = await write('admin_decide_dealer', { p_org: orgId, p_approve: true, p_brands: brands, p_pricing_policy: 'MRP' });
  const login = waiting?.owner_id;
  if (result.ok && waiting && login) after(() => notifyDealerApproved(login, waiting.dealer_code));
  return result;
}

/** Owner, or a manager with customers: give a firm another salesperson. The database accepts Sales Staff only (049). */
export async function setDealerSalesperson(orgId: string, salespersonId: string): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const parsed = z.object({ orgId: z.uuid(), salespersonId: z.uuid('Choose the assigned salesperson') }).safeParse({ orgId, salespersonId });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return write('admin_update_dealer_org', { p_org: parsed.data.orgId, p_salesperson_id: parsed.data.salespersonId });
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

/** Owner, or a manager with customers. The database refuses dealer price from anyone but the owner. */
export async function setDealerPricing(orgId: string, input: z.input<typeof pricing>): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(orgId);
  const parsed = pricing.safeParse(input);
  if (!id.success) return { ok: false, error: FAILED };
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return write('admin_set_dealer_pricing', pricingArgs(id.data, parsed.data));
}

/** Catalogue access picker index (055). Stripped by both SQL and `guardPricePayload` to the caller's price access. */
export async function loadCatalogueIndex(): Promise<ActionResult<CatalogueIndex>> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const loaded = await loadCatalogueAccessIndex(auth.profile);
  if (!loaded.ok) return { ok: false, error: dbError(loaded.error) };
  return { ok: true, data: loaded.data };
}

/** Owner, or a manager with customers: update a dealer firm's brands, categories, price limit, models and colours (055). */
export async function setDealerCatalogueAccess(orgId: string, input: z.input<typeof catalogueAccessInput>): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const id = z.uuid().safeParse(orgId);
  const parsed = catalogueAccessInput.safeParse(input);
  if (!id.success) return { ok: false, error: FAILED };
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  return write('admin_set_dealer_catalogue_access', { p_org: id.data, p_access: parsed.data });
}

export async function decideSeatRequest(orgId: string, approve: boolean): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const parsed = z.object({ id: z.uuid(), approve: z.boolean() }).safeParse({ id: orgId, approve });
  if (!parsed.success) return { ok: false, error: FAILED };
  return write('admin_decide_seat_request', { p_org: parsed.data.id, p_approve: parsed.data.approve });
}

/** A team login the dealer's firm invited (038). Approving needs a free seat; rejecting ends its access at once. */
export async function decideDealerStaff(profileId: string, decision: 'APPROVE' | 'REJECT'): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const parsed = z.object({ id: z.uuid(), decision: z.enum(['APPROVE', 'REJECT']) }).safeParse({ id: profileId, decision });
  if (!parsed.success) return { ok: false, error: FAILED };
  const result = await write('admin_decide_dealer_staff', { p_profile_id: parsed.data.id, p_decision: parsed.data.decision });
  if (result.ok && parsed.data.decision === 'APPROVE') {
    await alertApproved((o) => {
      const member = o.dealers.flatMap((f) => f.staff ?? []).find((s) => s.id === parsed.data.id);
      return member ? { id: member.id, partnerId: member.code } : null;
    });
  }
  return result;
}

/** Switching off ends the login's sessions at once, and the firm cannot switch it back on. */
export async function setDealerPersonActive(profileId: string, active: boolean): Promise<ActionResult> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const parsed = z.object({ id: z.uuid(), active: z.boolean() }).safeParse({ id: profileId, active });
  if (!parsed.success) return { ok: false, error: FAILED };
  return write('admin_set_dealer_person_active', { p_profile: parsed.data.id, p_active: parsed.data.active });
}

/**
 * Whose catalogue reference this is: a 6-character login code, or a `6-4` code that also names the product. Every code is
 * worked out again and compared, so nothing about it is stored. An empty list means no login has that code. Read only, through
 * the caller's own session.
 *
 * The owner is looked up in BOTH worlds: dealer logins and every internal staff profile (active, switched off or retired, so a
 * person who left after a photo leaked is still found), and the product part searches ALL products, hidden ones included. An
 * approver who is not the owner traces dealers ONLY: a staff code is never compared for them, so nobody else can probe the
 * staff list by trying codes.
 */
export async function traceRefCode(code: string): Promise<ActionResult<TracedAccount[]>> {
  const auth = await approver();
  if (!auth.ok) return auth;
  const isOwner = auth.profile.role === 'super_admin';
  const parsed = z.string().max(40).safeParse(code);
  const wanted = parsed.success ? parseRefCode(parsed.data) : null;
  if (!wanted) return { ok: false, error: 'A code is 6 characters, or 6 and then 4 (8K4M2P-7QXA). Codes never contain 0, 1, I, L, O or U.' };
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('admin_list_dealers');
  // The owner can still trace staff when the dealer tables are not set up; an approver has nothing else to search.
  if (error && !isOwner) return { ok: false, error: dbError(error) };
  if (error) console.error('[dealers] trace list', error.message);

  const found: TracedAccount[] = [];
  const brands = new Map<string, Brand[]>();
  for (const d of ((data as DealerOverview | null)?.dealers ?? [])) {
    const firmStatus = d.status === 'ACTIVE' ? null : DEALER_STATUS_LABEL[d.status];
    if (dealerTraceCode(d.dealer_code) === wanted.login) {
      brands.set(d.dealer_code, d.allowed_brands);
      const status = firmStatus ?? (d.owner?.activated_at ? 'Active' : 'Not activated yet');
      found.push({ kind: 'dealer', code: d.dealer_code, name: d.contact_name ?? 'Owner', firm: d.firm, mobile: d.mobile, role: 'Firm login', status });
    }
    for (const s of d.staff ?? []) {
      if (dealerTraceCode(s.code) !== wanted.login) continue;
      brands.set(s.code, d.allowed_brands);
      const status = !s.is_active ? 'Switched off' : (firmStatus ?? (s.activated_at ? 'Active' : 'Not activated yet'));
      found.push({ kind: 'dealer', code: s.code, name: s.name, firm: d.firm, mobile: s.mobile, role: 'Team login', status });
    }
  }

  if (isOwner) {
    // staff_profiles() is the owner's own read of the directory; the roster is small, and the retired roles are included on purpose.
    const { data: people, error: staffError } = await supabase
      .rpc('staff_profiles')
      .select('employee_code, full_name, phone, designation, department, organisation, role, is_active, approval_status')
      .in('role', [...INTERNAL_ROLES, ...RETIRED_ROLES])
      .neq('role', 'super_admin');
    if (staffError) {
      console.error('[dealers] trace staff', staffError.message);
      return { ok: false, error: 'Could not read the staff list. Try again.' };
    }
    for (const p of (people ?? []) as StaffTraceRow[]) {
      if (!p.employee_code || staffTraceCode(p.employee_code) !== wanted.login) continue;
      const retired = (RETIRED_ROLES as readonly string[]).includes(p.role);
      const status = retired ? 'Retired role' : !p.is_active ? 'Switched off' : p.approval_status !== 'APPROVED' ? 'Waiting for approval' : 'Active';
      found.push({
        kind: 'staff',
        code: p.employee_code,
        name: p.full_name,
        department: p.department,
        designation: p.designation,
        role: ROLE_LABEL[p.role] ?? p.role,
        organisation: p.organisation,
        mobile: p.phone,
        status,
      });
    }
  }
  if (!wanted.product || !found.length) return { ok: true, data: found };

  try {
    const products = await matchRefProducts(
      found.map((a) => ({ code: a.code, kind: a.kind, brands: a.kind === 'dealer' ? (brands.get(a.code) ?? []) : [] })),
      wanted.product,
      isOwner ? 'all' : 'published',
    );
    return { ok: true, data: found.map((a) => ({ ...a, products: products.get(traceKey(a)) ?? [] })) };
  } catch (e) {
    console.error('[dealers] trace products', e);
    return { ok: false, error: 'Found the login, but could not read the products. Try again, or search with the first 6 characters.' };
  }
}

type StaffTraceRow = {
  employee_code: string | null;
  full_name: string;
  phone: string | null;
  designation: string | null;
  department: string | null;
  organisation: string | null;
  role: UserRole;
  is_active: boolean;
  approval_status: string;
};
