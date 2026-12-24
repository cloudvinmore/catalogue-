'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { z } from 'zod';
import { authorizePermission, requirePermission, requireSession } from '@/lib/auth/session';
import { canReleaseVisit, sharesOwnCard } from '@/lib/auth/permissions';
import { cookies } from 'next/headers';
import { activateVisit, deactivateVisit, getActiveCustomer } from '@/lib/customer-session';
import { customerSearchRows, findReturningCustomer, listSalesExecutives, lookupCustomerIdentities } from '@/lib/customers';
import { closeVisit, startVisit } from '@/lib/visit-lock';
import { getGstProfile } from '@/lib/gst/adapter';
import { saveSearch } from '@/lib/search-cookie';
import { BRAND_COOKIE } from '@/lib/catalogue-shared';
import { MAX_SHORTLIST } from '@/lib/shortlist-storage';
import { isB2B, SESSION_BRANDS, VISIT_CHANNELS, visitLockMessage, type Segment, type CustomerSearchRow, type SessionBrand, type VisitChannel } from '@/lib/customer-shared';
import { getPresentMode } from '@/lib/present';
import { firstNameOf, readMyCard } from '@/lib/my-card';
import { cardPathFor, completeProfileSchema, editCustomerSchema, onboardingSchema, quickCustomerSchema } from '@/lib/validation/customer';
import type { BrandView } from '@/lib/catalogue-shared';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { safeNextPath, type ActionResult } from '@/lib/utils';
import { dbMessage } from '@/lib/db-messages';
import { VISIT_OUTCOMES, readFollowupNote } from '@/lib/followups-shared';

const uuid = z.string().uuid();
const CLOSE_FAILED = 'Unable to finish with this customer. Please try again.';

const searchTerm = z.string().trim().max(60).catch('');
/** The filters the Customers search box carries along (never the date: a search looks across all customers). None is personal. */
const CUSTOMER_FILTERS = ['find', 'next'] as const;

/** The Customers search box. The term (name, mobile, GSTIN) arrives in the POST body and never reaches the URL. */
export async function searchCustomers(form: FormData): Promise<void> {
  const profile = await requirePermission('manage_customers');
  const q = searchTerm.parse(form.get('q') ?? '');
  await saveSearch('customers', profile.id, q);
  const params = new URLSearchParams();
  for (const key of CUSTOMER_FILTERS) {
    const value = searchTerm.parse(form.get(key) ?? '');
    const safe = key === 'next' ? safeNextPath(value, '') : value;
    if (safe) params.set(key, safe);
  }
  if (q) params.set('s', '1');
  const qs = params.toString();
  redirect(qs ? `/customers?${qs}` : '/customers');
}

/** The person's own latest customers, for Quick Attend. Read when the dialog opens, never with the page. */
export async function recentCustomers(): Promise<ActionResult<CustomerSearchRow[]>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  try {
    return { ok: true, data: await customerSearchRows({ limit: 6 }) };
  } catch (e) {
    console.error('[quick-attend] recent customers', e);
    return { ok: false, error: 'Unable to load recent customers.' };
  }
}

export type CreateCustomerResult = { ok: true; data: { redirect: string } } | { ok: false; error: string; existingId?: string; field?: string };

/**
 * Save a visitor (EVERY visitor, retail walk-ins included) and open their first visit in one database transaction,
 * make them the active customer, and say where to go next (the
 * page that asked, else the catalogue). An existing customer (same GSTIN, then same mobile) is never
 * duplicated: the caller is pointed at the returning-visitor path instead. The GST health is read from the server cache,
 * never trusted from the browser, and a failed GST check never blocks saving.
 */
export async function createCustomerAndStartVisit(input: unknown, next?: string): Promise<CreateCustomerResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return { ok: false, error: auth.error };
  // The quick capture says so with profile_complete: false; everything it leaves out starts empty.
  const quick = (input as { profile_complete?: unknown } | null)?.profile_complete === false;
  const parsed = quick ? quickCustomerSchema.safeParse(input) : onboardingSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue?.message ?? 'Review the highlighted fields.', field: issue?.path[0]?.toString() };
  }
  const data0 = parsed.data;
  const note = 'note' in data0 ? data0.note : '';
  const c =
    'profile_complete' in data0
      ? { ...data0, whatsapp_same: true, whatsapp_number: '', gstin: '', billing_address: '', shipping_same: true, shipping_address: '', assigned_salesman_id: '', card_front_url: '', card_back_url: '' }
      : data0;
  const brand: SessionBrand = c.brand; // the catalogue chosen for this visit, for every customer type

  const ownCards = cardPathFor(auth.profile.id);
  for (const p of [c.card_front_url, c.card_back_url]) if (p && !ownCards.test(p)) return { ok: false, error: 'The visiting card upload is not valid. Take the photo again.' };

  const keepGstin = c.segment === 'B2B_REGISTERED' || c.segment === 'ARCHITECT_DESIGNER' ? c.gstin : '';
  const existing = await findReturningCustomer({ gstin: keepGstin, mobile: c.mobile_number });
  if (existing) {
    return {
      ok: false,
      existingId: existing.id,
      // A colleague's customer is named too: the person just typed their exact number (048).
      error: existing.matchedBy === 'gstin' ? `This GSTIN belongs to ${existing.full_name}. Attend them from their profile.` : `This mobile number belongs to ${existing.full_name}. Attend them from their profile.`,
    };
  }

  // The GST lookup (cache or Sandbox) and the salesperson check do not depend on each other: one wait, not two.
  const healthRead = keepGstin
    ? getGstProfile(keepGstin).then(
        (r): string => r.profile.health,
        (): string => 'NOT_CHECKED', // non-blocking by design
      )
    : Promise.resolve('NOT_CHECKED');
  const b2b = isB2B(c.segment);
  const [health, salesman, supabase] = await Promise.all([healthRead, b2b ? validSalesperson(c.assigned_salesman_id) : Promise.resolve(''), createClient()]);

  const { data, error } = await supabase.rpc('create_customer_with_visit', {
    p_customer: {
      full_name: c.full_name,
      mobile_number: c.mobile_number,
      whatsapp_number: c.whatsapp_same ? c.mobile_number : c.whatsapp_number,
      business_name: c.business_name,
      segment: c.segment,
      gstin: keepGstin,
      gst_health_status: health,
      billing_address: c.billing_address,
      shipping_address: c.shipping_same ? c.billing_address : c.shipping_address,
      assigned_salesman_id: salesman,
      card_front_url: c.card_front_url,
      card_back_url: c.card_back_url,
      notes: note,
      profile_complete: !quick,
    },
    p_brand: brand,
    p_channel: c.channel,
  });
  if (error || !data) {
    if (error?.code === '23505') return { ok: false, error: 'A customer with this GSTIN is already saved.', field: 'gstin' };
    return { ok: false, error: 'Unable to save the customer. Please try again.' };
  }
  const ids = data as { customer_id: string; visit_id: string };
  await activateVisit(ids.customer_id, ids.visit_id, brand, c.segment);
  revalidatePath('/', 'layout');
  return { ok: true, data: { redirect: safeNextPath(next, '/catalogue') } };
}

/** The id only if it is on the salesperson list (sales staff or a sales manager, active), else ''. */
async function validSalesperson(id: string): Promise<string> {
  return id && (await listSalesExecutives()).some((x) => x.id === id) ? id : '';
}

/** Returning customer: a new visit row, visit_count + 1, then back to `next` (else the catalogue). No duplicate profile. */
export async function startCustomerSession(
  customerId: string,
  brand?: SessionBrand,
  opts: { next?: string; channel?: VisitChannel } = {},
): Promise<ActionResult<{ redirect: string }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(customerId).success) return { ok: false, error: 'This customer could not be found. Refresh the page and try again.' };
  const supabase = await createClient();
  // Null for a colleague's customer found by their exact number (048): RLS opens the row once the visit below is this person's.
  const { data: known } = await supabase.from('customers').select('id, segment, default_brand_view').eq('id', customerId).maybeSingle();
  const asked = brand && SESSION_BRANDS.includes(brand) ? brand : (known?.default_brand_view as SessionBrand | undefined);
  const use: SessionBrand = asked && SESSION_BRANDS.includes(asked) ? asked : 'BOTH'; // an older saved value outside the list shows everything
  const channel = z.enum(VISIT_CHANNELS).catch('SHOWROOM').parse(opts.channel);
  const visit = await startVisit(supabase, customerId, use, channel);
  if (!visit.ok) return visit;
  const customer = known ?? (await supabase.from('customers').select('id, segment').eq('id', customerId).maybeSingle()).data;
  if (!customer) {
    await closeVisit(visit.visitId);
    return { ok: false, error: 'Customer not found.' };
  }
  await activateVisit(customerId, visit.visitId, visit.brand, customer.segment as Segment);
  revalidatePath('/', 'layout');
  return { ok: true, data: { redirect: safeNextPath(opts.next, '/catalogue') } };
}

export async function endCustomerSession(): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const active = await getActiveCustomer();
  if (active && !(await closeVisit(active.visitId))) return { ok: false, error: CLOSE_FAILED };
  await deactivateVisit();
  revalidatePath('/', 'layout');
  return { ok: true };
}

/**
 * Remembers the catalogue to browse when NO customer is in session (quick reference). While a visit is open the catalogue is
 * locked to the brand chosen for it: this refuses, so nothing can widen or swap it mid-session. To change it, end the visit and
 * start a new one with the other brand (the customer's page: Start a new visit).
 */
export async function switchCustomerBrand(brand: SessionBrand): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!SESSION_BRANDS.includes(brand)) return { ok: false, error: 'This brand could not be found. Refresh the page and try again.' };
  if (await getActiveCustomer()) return { ok: false, error: 'The catalogue is locked to this customer. Finish with them to change it.' };
  const present = await getPresentMode(auth.profile.id);
  if (present) return { ok: false, error: 'End the presentation to change the catalogue.' };
  (await cookies()).set(BRAND_COOKIE, brand, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 });
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** "Refresh GST" on a customer: ignores the cache, re-fetches, and stores the new rating on the customer. */
export async function refreshCustomerGst(customerId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(customerId).success) return { ok: false, error: 'This customer could not be found. Refresh the page and try again.' };
  const supabase = await createClient();
  const { data: customer } = await supabase.from('customers').select('id, gstin').eq('id', customerId).maybeSingle();
  if (!customer?.gstin) return { ok: false, error: 'This customer has no GSTIN.' };
  try {
    const { profile } = await getGstProfile(customer.gstin, { refresh: true });
    await supabase.from('customers').update({ gst_health_status: profile.health }).eq('id', customerId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'GST verification is unavailable.' };
  }
  revalidatePath(`/customers/${customerId}`);
  return { ok: true };
}

/** Called from the product page while presenting: adds the product and its categories to the visit (de-duplicated). */
export async function recordInterest(productId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(productId).success) return { ok: false, error: 'This product could not be found. Refresh the page and try again.' };
  const active = await getActiveCustomer();
  if (!active) return { ok: true };
  const supabase = await createClient();
  const { data: product } = await supabase.from('products_public').select('id, categories').eq('id', productId).maybeSingle();
  if (!product) return { ok: false, error: 'This product could not be found. Refresh the page and try again.' };
  const { error } = await supabase.rpc('record_visit_interest', { p_visit: active.visitId, p_product: productId, p_categories: (product.categories as string[]) ?? [] });
  return error ? { ok: false, error: 'Unable to save the product of interest.' } : { ok: true };
}

const interestSchema = z.array(uuid).max(MAX_SHORTLIST);

/**
 * Adds each live product (and its categories) to the visit's interest list. The writes go out together (a 12-piece shortlist was
 * 12 round trips in a row): record_visit_interest is ONE atomic UPDATE that appends to the array already stored, so concurrent
 * calls queue on the row lock and each builds on the last one's result; none overwrites another.
 */
async function recordVisitProducts(visitId: string, productIds: string[]): Promise<number | null> {
  if (!productIds.length) return 0;
  const supabase = await createClient();
  const { data, error } = await supabase.from('products_public').select('id, categories').in('id', productIds);
  if (error) return null;
  const rows = (data ?? []) as { id: string; categories: string[] | null }[];
  const results = await Promise.all(rows.map((p) => supabase.rpc('record_visit_interest', { p_visit: visitId, p_product: p.id, p_categories: p.categories ?? [] })));
  if (results.some((r) => r.error)) return null;
  return rows.length;
}

/** "Save to customer" on the Lookbook: these pieces go on the active visit's interest list. */
export async function saveVisitInterest(productIds: unknown): Promise<ActionResult<{ saved: number }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const parsed = interestSchema.min(1).safeParse(productIds);
  if (!parsed.success) return { ok: false, error: `Select 1 to ${MAX_SHORTLIST} products first.` };
  const active = await getActiveCustomer();
  if (!active) return { ok: false, error: 'There is no current customer.' };
  const saved = await recordVisitProducts(active.visitId, parsed.data);
  if (saved === null) return { ok: false, error: 'Unable to save these to the customer. Please try again.' };
  revalidatePath(`/customers/${active.customerId}`);
  return { ok: true, data: { saved } };
}

/** The active customer's WhatsApp number, asked for only when a lookbook is about to be sent. */
export async function getActiveWhatsapp(): Promise<ActionResult<{ phone: string | null }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const active = await getActiveCustomer();
  if (!active) return { ok: true, data: { phone: null } };
  const supabase = await createClient();
  const { data } = await supabase.from('customers').select('whatsapp_number, mobile_number').eq('id', active.customerId).maybeSingle();
  return { ok: true, data: { phone: (data?.whatsapp_number as string | null) || (data?.mobile_number as string | null) || null } };
}

/**
 * The signed-in salesperson's own public card link, for "Show my card" and the close-session "Save my contact" line.
 * Refused for the owner (no public card), Digital Marketing and the driver, and in Present mode. The token comes only
 * through my_profile() (034); nothing but the link, a first name and the company (for the QR's emblem) leaves the server.
 */
export async function getMyCardLink(): Promise<ActionResult<{ url: string; firstName: string; organisation: string }>> {
  const profile = await requireSession();
  const refused = { ok: false as const, error: 'Your account has no contact card to share.' };
  if (!sharesOwnCard(profile)) return refused;
  if (await getPresentMode(profile.id)) return { ok: false, error: 'End the presentation to show your card.' };
  const card = await readMyCard(await createClient(), profile);
  if (!card) return refused;
  return { ok: true, data: { ...card, firstName: firstNameOf(profile.full_name) } };
}

/** Fills in what the quick capture skipped, through the staff member's own session (RLS), and marks the profile complete. */
export async function completeCustomerProfile(customerId: string, input: unknown): Promise<{ ok: true } | { ok: false; error: string; existingId?: string }> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(customerId).success) return { ok: false, error: 'This customer could not be found. Refresh the page and try again.' };
  const parsed = completeProfileSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  const f = parsed.data;
  const ownCards = cardPathFor(auth.profile.id);
  for (const path of [f.card_front_url, f.card_back_url]) if (path && !ownCards.test(path)) return { ok: false, error: 'The visiting card upload is not valid. Take the photo again.' };

  const supabase = await createClient();
  const { data: customer } = await supabase.from('customers').select('id, segment, mobile_number').eq('id', customerId).maybeSingle();
  if (!customer) return { ok: false, error: 'Customer not found.' };

  const gstin = customer.segment === 'B2B_REGISTERED' || customer.segment === 'ARCHITECT_DESIGNER' ? f.gstin : '';
  let health: string | null = null;
  if (gstin) {
    try {
      health = (await getGstProfile(gstin)).profile.health;
    } catch {
      health = 'NOT_CHECKED'; // non-blocking, as in onboarding
    }
  }

  const { data: updated, error } = await supabase
    .from('customers')
    .update({
      whatsapp_number: f.whatsapp_number || customer.mobile_number,
      business_name: f.business_name || null,
      billing_address: f.billing_address || null,
      shipping_address: (f.shipping_same ? f.billing_address : f.shipping_address) || null,
      assigned_salesman_id: (await validSalesperson(f.assigned_salesman_id)) || null,
      ...(gstin ? { gstin, gst_health_status: health } : {}),
      ...(f.card_front_url ? { card_front_url: f.card_front_url } : {}),
      ...(f.card_back_url ? { card_back_url: f.card_back_url } : {}),
      profile_complete: true,
    })
    .eq('id', customerId)
    .select('id');
  if (error?.code === '23505') {
    const other = await findReturningCustomer({ gstin });
    return { ok: false, error: `This GSTIN belongs to ${other?.business_name || other?.full_name || 'another customer'}.`, existingId: other?.own ? other.id : undefined };
  }
  if (error || !updated?.length) return { ok: false, error: 'Unable to save the profile. Please try again.' };
  revalidatePath(`/customers/${customerId}`);
  revalidatePath('/customers');
  return { ok: true };
}

/** Corrects a saved customer's contact details, with the staff member's own session (RLS). Never the customer type. */
export async function updateCustomerDetails(customerId: string, input: unknown): Promise<{ ok: true } | { ok: false; error: string; existingId?: string }> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(customerId).success) return { ok: false, error: 'This customer could not be found. Refresh the page and try again.' };
  const parsed = editCustomerSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Review the highlighted fields.' };
  const f = parsed.data;

  const supabase = await createClient();
  const { data: customer } = await supabase.from('customers').select('id, segment, mobile_number, gstin, assigned_salesman_id').eq('id', customerId).maybeSingle();
  if (!customer) return { ok: false, error: 'Customer not found.' };

  if (f.mobile_number !== customer.mobile_number) {
    const holders = await lookupCustomerIdentities({ mobile: f.mobile_number });
    if (!holders) return { ok: false, error: 'Unable to check that mobile number. Please try again.' };
    const other = holders.find((h) => h.id !== customerId);
    if (other) {
      // Only link to them when this person may open them (048).
      const { data: visible } = await supabase.from('customers').select('id').eq('id', other.id).maybeSingle();
      return { ok: false, error: `This mobile number is already saved for ${other.full_name}.`, existingId: visible ? other.id : undefined };
    }
  }

  const takesGstin = customer.segment === 'B2B_REGISTERED' || customer.segment === 'ARCHITECT_DESIGNER';
  const gstinChanged = takesGstin && f.gstin !== (customer.gstin ?? '');
  let health = 'NOT_CHECKED';
  if (gstinChanged && f.gstin) {
    health = await getGstProfile(f.gstin).then(
      (r): string => r.profile.health,
      (): string => 'NOT_CHECKED', // non-blocking, as in onboarding
    );
  }

  // An unchanged assignment is left alone, even if that person has since lost customer rights.
  let salesman = (customer.assigned_salesman_id as string | null) ?? null;
  if (f.assigned_salesman_id !== (salesman ?? '')) {
    salesman = (await validSalesperson(f.assigned_salesman_id)) || null;
    if (f.assigned_salesman_id && !salesman) return { ok: false, error: 'That person cannot be assigned customers.' };
  }

  const { data: updated, error } = await supabase
    .from('customers')
    .update({
      full_name: f.full_name,
      mobile_number: f.mobile_number,
      whatsapp_number: f.whatsapp_number || f.mobile_number,
      business_name: f.business_name || null,
      billing_address: f.billing_address || null,
      shipping_address: (f.shipping_same ? f.billing_address : f.shipping_address) || null,
      assigned_salesman_id: salesman,
      ...(gstinChanged ? { gstin: f.gstin || null, gst_health_status: health } : {}),
    })
    .eq('id', customerId)
    .select('id');
  if (error?.code === '23505') {
    const other = await findReturningCustomer({ gstin: f.gstin });
    return { ok: false, error: `This GSTIN belongs to ${other?.business_name || other?.full_name || 'another customer'}.`, existingId: other?.own ? other.id : undefined };
  }
  if (error || !updated?.length) return { ok: false, error: 'Unable to save the details. Please try again.' };
  revalidatePath('/', 'layout'); // the customer strip shows the name on every screen
  return { ok: true };
}

export type HandoverTarget = { id: string; full_name: string; designation: string | null; can_quote: boolean };

/** Colleagues who can take over a visit (those who can also quote come first). */
export async function listHandoverTargets(): Promise<ActionResult<HandoverTarget[]>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('handover_targets');
  if (error) return { ok: false, error: 'Unable to load your colleagues. Please try again.' };
  return { ok: true, data: (data ?? []) as HandoverTarget[] };
}

/** The visit moves to a colleague and ends on this screen at once. */
export async function handOverVisit(toProfileId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(toProfileId).success) return { ok: false, error: 'Choose a colleague.' };
  const active = await getActiveCustomer();
  if (!active) return { ok: false, error: 'You are not attending a customer to hand over.' };
  const supabase = await createClient();
  const { error } = await supabase.rpc('handover_customer_visit', { p_visit: active.visitId, p_to: toProfileId });
  if (error) return { ok: false, error: dbMessage(error, 'Unable to hand over this customer. Please try again.', 'hand over visit') };
  await deactivateVisit();
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Pick up a visit a colleague handed over. */
export async function resumeHandedVisit(visitId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(visitId).success) return { ok: false, error: 'This customer could not be found. Refresh the page and try again.' };
  const supabase = await createClient();
  const { data: visit } = await supabase.from('customer_visits').select('id, customer_id, handled_by, handed_over_at, brand_presented').eq('id', visitId).maybeSingle();
  if (!visit || visit.handled_by !== auth.profile.id || !visit.handed_over_at) return { ok: false, error: 'This customer is no longer with you.' };
  if (Date.now() - new Date(visit.handed_over_at).getTime() > 12 * 60 * 60_000) return { ok: false, error: 'This handover has ended. Attend the customer again from Customers.' };
  const { data: owner } = await supabase.from('customers').select('segment').eq('id', visit.customer_id).maybeSingle();
  if (!owner) return { ok: false, error: 'Customer not found.' };
  // Claims it for this device (037): refused once it was closed, ran out, or is already open on another of theirs.
  const { error } = await supabase.rpc('resume_handed_visit', { p_visit: visit.id });
  if (error) return { ok: false, error: visitLockMessage(error) ?? dbMessage(error, 'Unable to continue with this customer. Please try again.', 'resume visit') };
  await activateVisit(visit.customer_id, visit.id, (visit.brand_presented as BrandView | null) ?? 'BOTH', owner.segment as Segment);
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Removes visiting-card uploads the user abandoned (service role, only paths under their own folder). */
export async function discardCardUploads(paths: string[]): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const own = cardPathFor(auth.profile.id);
  const safe = (Array.isArray(paths) ? paths : []).filter((p) => typeof p === 'string' && own.test(p)).slice(0, 4);
  if (safe.length) await createAdminClient().storage.from('visiting-cards').remove(safe);
  return { ok: true };
}

const followupInputSchema = z.object({
  customerId: uuid,
  visitId: uuid.optional().nullable(),
  dueDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Choose a valid follow-up date.')
    .refine((d) => {
      const [y, m, day] = d.split('-').map(Number);
      const dt = new Date(Date.UTC(y, m - 1, day));
      return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === day;
    }, 'Choose a valid follow-up date.'),
  // The note carries the method and time too ("Call at 10:30 AM. …"), so the reason is what is left without them.
  note: z
    .string({ error: 'Add a reason for the follow-up.' })
    .trim()
    .max(500, 'Note can be at most 500 characters.')
    .refine((n) => readFollowupNote(n).note !== '', 'Add a reason for the follow-up.'),
});

/** Schedule a follow-up reminder for a customer (session write; RLS scopes to own / manager team / owner). */
export async function scheduleFollowup(input: unknown): Promise<ActionResult<{ id: string }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const parsed = followupInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the follow-up date and note.' };
  const f = parsed.data;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('customer_followups')
    .insert({
      customer_id: f.customerId,
      visit_id: f.visitId ?? null,
      assigned_to: auth.profile.id,
      due_date: f.dueDate,
      note: f.note || null,
      created_by: auth.profile.id,
    })
    .select('id')
    .single();
  if (error || !data) return { ok: false, error: 'Unable to schedule the follow-up. Please try again.' };
  revalidatePath('/');
  revalidatePath('/customers');
  revalidatePath(`/customers/${f.customerId}`);
  return { ok: true, data: { id: data.id as string } };
}

/** Update a follow-up reminder's status (DONE, DISMISSED, or re-OPEN). */
export async function updateFollowupStatus(followupId: string, status: 'OPEN' | 'DONE' | 'DISMISSED'): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(followupId).success) return { ok: false, error: 'This follow-up could not be found. Refresh the page and try again.' };
  if (!['OPEN', 'DONE', 'DISMISSED'].includes(status)) return { ok: false, error: 'Unable to process this request. Please try again.' };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('customer_followups')
    .update({ status })
    .eq('id', followupId)
    .select('id, customer_id')
    .maybeSingle();
  if (error || !data) return { ok: false, error: 'Unable to update the follow-up. Please try again.' };
  revalidatePath('/');
  revalidatePath('/customers');
  if (data.customer_id) revalidatePath(`/customers/${data.customer_id}`);
  return { ok: true };
}

/** Move an open follow-up to another day (its note, with the method and time, is written again). RLS decides whose. */
export async function rescheduleFollowup(followupId: string, input: unknown): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(followupId).success) return { ok: false, error: 'This follow-up could not be found. Refresh the page and try again.' };
  const parsed = followupInputSchema.pick({ dueDate: true, note: true }).safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the follow-up date and note.' };
  const supabase = await createClient();
  const { data, error } = await supabase
    .from('customer_followups')
    .update({ due_date: parsed.data.dueDate, note: parsed.data.note || null })
    .eq('id', followupId)
    .eq('status', 'OPEN')
    .select('customer_id')
    .maybeSingle();
  if (error || !data) return { ok: false, error: 'Unable to reschedule the follow-up. Refresh the page and try again.' };
  revalidatePath('/');
  revalidatePath('/customers');
  revalidatePath(`/customers/${data.customer_id as string}`);
  return { ok: true };
}

/**
 * The owner's and a team manager's emergency release: someone left without closing. The database decides who may.
 */
export async function endActiveVisit(visitId: string, customerId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!canReleaseVisit(auth.profile)) return { ok: false, error: 'Only the owner or your manager can release a colleague’s customer.' };
  if (!uuid.safeParse(visitId).success || !uuid.safeParse(customerId).success) return { ok: false, error: 'This customer could not be found. Refresh the page and try again.' };
  if (!(await closeVisit(visitId))) return { ok: false, error: 'Unable to release this customer. Please try again.' };
  revalidatePath(`/customers/${customerId}`);
  revalidatePath('/', 'layout');
  return { ok: true };
}

/**
 * End the active visit. The shortlist (if any) is saved to the visit's interest first, then how the visit went, then the
 * follow-up (if asked); a failure in any of them keeps the visit open, so nothing is lost.
 */
export async function endCustomerSessionWithFollowup(followup?: { dueDate: string; note?: string }, interestedProductIds: string[] = [], outcome?: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  const interest = interestSchema.safeParse(interestedProductIds);
  if (!interest.success) return { ok: false, error: 'Unable to read the shortlist. Clear it and try again.' };
  const active = await getActiveCustomer();
  // Handed over or closed elsewhere while this sheet was open: say so rather than dropping the reminder silently.
  if (!active && followup) return { ok: false, error: 'You are no longer attending this customer, so no follow-up was saved. Add it from the customer page, or finish without one.' };
  if (active && (await recordVisitProducts(active.visitId, interest.data)) === null) {
    return { ok: false, error: 'Unable to save the shortlist. You are still attending this customer.' };
  }
  if (outcome && active) {
    const picked = z.enum(VISIT_OUTCOMES).safeParse(outcome);
    if (!picked.success) return { ok: false, error: 'Choose an outcome from the list.' };
    const supabase = await createClient();
    const { data: visit, error: readError } = await supabase.from('customer_visits').select('visit_notes').eq('id', active.visitId).maybeSingle();
    if (readError) return { ok: false, error: 'Unable to save the outcome. You are still attending this customer.' };
    // Written once however often Close is tried, and after any note the visit already carries.
    const line = `Outcome: ${picked.data}`;
    const kept = ((visit?.visit_notes as string | null) ?? '').split('\n').filter((l) => l.trim() && !l.startsWith('Outcome: '));
    const { data: saved, error } = await supabase
      .from('customer_visits')
      .update({ visit_notes: [...kept, line].join('\n') })
      .eq('id', active.visitId)
      .select('id')
      .maybeSingle();
    if (error || !saved) return { ok: false, error: 'Unable to save the outcome. You are still attending this customer.' };
  }
  if (followup && active) {
    const parsed = followupInputSchema.safeParse({
      customerId: active.customerId,
      visitId: active.visitId,
      dueDate: followup.dueDate,
      note: followup.note,
    });
    if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the follow-up date and note.' };
    const f = parsed.data;
    const supabase = await createClient();
    const { error } = await supabase.from('customer_followups').insert({
      customer_id: f.customerId,
      visit_id: f.visitId ?? null,
      assigned_to: auth.profile.id,
      due_date: f.dueDate,
      note: f.note || null,
      created_by: auth.profile.id,
    });
    if (error) return { ok: false, error: 'Unable to save the follow-up reminder. You are still attending this customer.' };
    revalidatePath(`/customers/${active.customerId}`);
  }
  if (active && !(await closeVisit(active.visitId))) return { ok: false, error: CLOSE_FAILED };
  await deactivateVisit();
  revalidatePath('/', 'layout');
  return { ok: true };
}
