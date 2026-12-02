'use server';

import { revalidatePath } from 'next/cache';
import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { cookies } from 'next/headers';
import { activateVisit, deactivateVisit, getActiveCustomer } from '@/lib/customer-session';
import { findReturningCustomer } from '@/lib/customers';
import { getGstProfile } from '@/lib/gst/adapter';
import { BRAND_COOKIE } from '@/lib/catalogue-shared';
import { isB2B, isMrpOnlySegment, SESSION_BRANDS, VISIT_CHANNELS, type SessionBrand, type VisitChannel } from '@/lib/customer-shared';
import { cardPathFor, onboardingSchema } from '@/lib/validation/customer';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { safeNextPath, type ActionResult } from '@/lib/utils';

const uuid = z.string().uuid();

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
  const parsed = onboardingSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return { ok: false, error: issue?.message ?? 'Check the form.', field: issue?.path[0]?.toString() };
  }
  const c = parsed.data;
  const brand: SessionBrand = isMrpOnlySegment(c.segment) ? 'BOTH' : c.brand; // no brand split for retail and architects

  const ownCards = cardPathFor(auth.profile.id);
  for (const p of [c.card_front_url, c.card_back_url]) if (p && !ownCards.test(p)) return { ok: false, error: 'The visiting card upload is not valid. Take the photo again.' };

  const keepGstin = c.segment === 'B2B_REGISTERED' || c.segment === 'ARCHITECT_DESIGNER' ? c.gstin : '';
  const existing = await findReturningCustomer({ gstin: keepGstin, mobile: c.mobile_number });
  if (existing) {
    return {
      ok: false,
      existingId: existing.id,
      error: existing.matchedBy === 'gstin' ? `This GSTIN is already saved for ${existing.full_name}. Start a new visit for them instead.` : `This mobile number is already saved for ${existing.full_name}. Start a new visit for them instead.`,
    };
  }

  let health: string = 'NOT_CHECKED';
  if (keepGstin) {
    try {
      health = (await getGstProfile(keepGstin)).profile.health;
    } catch {
      health = 'NOT_CHECKED'; // non-blocking by design
    }
  }

  const supabase = await createClient();
  const b2b = isB2B(c.segment);
  let salesman = b2b ? c.assigned_salesman_id : '';
  if (salesman) {
    const { data: s } = await supabase.from('profiles').select('id').eq('id', salesman).eq('role', 'sales_staff').eq('is_active', true).maybeSingle();
    if (!s) salesman = '';
  }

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
    },
    p_brand: brand,
  });
  if (error || !data) {
    if (error?.code === '23505') return { ok: false, error: 'A customer with this GSTIN is already saved.', field: 'gstin' };
    return { ok: false, error: 'Could not save the visitor. Try again.' };
  }
  const ids = data as { customer_id: string; visit_id: string };
  await activateVisit(ids.customer_id, ids.visit_id, brand);
  revalidatePath('/', 'layout');
  return { ok: true, data: { redirect: safeNextPath(next, '/catalogue') } };
}

/** Returning customer: a new visit row, visit_count + 1, then back to `next` (else the catalogue). No duplicate profile. */
export async function startCustomerSession(
  customerId: string,
  brand?: SessionBrand,
  opts: { next?: string; channel?: VisitChannel } = {},
): Promise<ActionResult<{ redirect: string }>> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(customerId).success) return { ok: false, error: 'Unknown customer.' };
  const supabase = await createClient();
  const { data: customer } = await supabase.from('customers').select('id, segment, default_brand_view').eq('id', customerId).maybeSingle();
  if (!customer) return { ok: false, error: 'Customer not found.' };
  const asked = brand && SESSION_BRANDS.includes(brand) ? brand : (customer.default_brand_view as SessionBrand);
  const use: SessionBrand = isMrpOnlySegment(customer.segment) ? 'BOTH' : asked;
  const channel = z.enum(VISIT_CHANNELS).catch('SHOWROOM').parse(opts.channel);
  const { data: visitId, error } = await supabase.rpc('start_customer_visit', { p_customer: customerId, p_brand: use, p_channel: channel });
  if (error || !visitId) return { ok: false, error: 'Could not start the visit. Try again.' };
  await activateVisit(customerId, visitId as string, use);
  revalidatePath('/', 'layout');
  return { ok: true, data: { redirect: safeNextPath(opts.next, '/catalogue') } };
}

export async function endCustomerSession(): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  await deactivateVisit();
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** Change the brand pool shown to the active customer (also remembered on the visit and as their default). */
export async function switchCustomerBrand(brand: SessionBrand): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!SESSION_BRANDS.includes(brand)) return { ok: false, error: 'Unknown brand.' };
  const active = await getActiveCustomer();
  if (active && isMrpOnlySegment(active.segment) && brand !== 'BOTH') return { ok: false, error: 'Retail buyers and architects see all products.' };
  const jar = await cookies();
  if (active) {
    const supabase = await createClient();
    await supabase.from('customer_visits').update({ brand_presented: brand }).eq('id', active.visitId);
    await supabase.from('customers').update({ default_brand_view: brand }).eq('id', active.customerId);
  }
  jar.set(BRAND_COOKIE, brand, { httpOnly: true, sameSite: 'lax', path: '/', maxAge: 12 * 60 * 60 });
  revalidatePath('/', 'layout');
  return { ok: true };
}

/** "Refresh GST" on a customer: ignores the cache, re-fetches, and stores the new rating on the customer. */
export async function refreshCustomerGst(customerId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(customerId).success) return { ok: false, error: 'Unknown customer.' };
  const supabase = await createClient();
  const { data: customer } = await supabase.from('customers').select('id, gstin').eq('id', customerId).maybeSingle();
  if (!customer?.gstin) return { ok: false, error: 'This customer has no GSTIN.' };
  try {
    const { profile } = await getGstProfile(customer.gstin, { refresh: true });
    await supabase.from('customers').update({ gst_health_status: profile.health }).eq('id', customerId);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : 'GST check is not available right now.' };
  }
  revalidatePath(`/customers/${customerId}`);
  return { ok: true };
}

/** Called from the product page while presenting: adds the product and its categories to the visit (de-duplicated). */
export async function recordInterest(productId: string): Promise<ActionResult> {
  const auth = await authorizePermission('manage_customers');
  if (!auth.ok) return auth;
  if (!uuid.safeParse(productId).success) return { ok: false, error: 'Unknown product.' };
  const active = await getActiveCustomer();
  if (!active) return { ok: true };
  const supabase = await createClient();
  const { data: product } = await supabase.from('products_public').select('id, categories').eq('id', productId).maybeSingle();
  if (!product) return { ok: false, error: 'Unknown product.' };
  const { error } = await supabase.rpc('record_visit_interest', { p_visit: active.visitId, p_product: productId, p_categories: (product.categories as string[]) ?? [] });
  return error ? { ok: false, error: 'Could not record interest.' } : { ok: true };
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
