import 'server-only';
import { cookies } from 'next/headers';
import { decodeVisitCookie } from '@/lib/customer-session';
import { createClient } from '@/lib/supabase/server';
import { visitLockMessage, VISIT_COOKIE, type SessionBrand, type VisitChannel, type VisitLock } from '@/lib/customer-shared';

/*
 * The exclusive customer visit (037): one handler on one device at a time, handover to move it. The database is the gate
 * (visit functions plus triggers on orders and order lines); these are the app's ways to it.
 */

type Sb = Awaited<ReturnType<typeof createClient>>;

/** Which of these customers this person cannot start a visit with right now, and who holds them. */
export async function getVisitLocks(customerIds: string[]): Promise<Map<string, VisitLock>> {
  const out = new Map<string, VisitLock>();
  if (!customerIds.length) return out;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('customer_visit_locks', { p_customers: customerIds });
  if (error) console.error('[visit-lock] locks', error.message); // the start itself is still refused by the database
  for (const r of (data ?? []) as { customer_id: string; visit_id: string; handler_name: string; own: boolean }[]) {
    out.set(r.customer_id, { visitId: r.visit_id, handlerName: r.handler_name, own: r.own });
  }
  return out;
}

export type StartedVisit = { ok: true; visitId: string; brand: SessionBrand } | { ok: false; error: string };

/**
 * Opens a visit, or returns this device's own open one. The brand comes back from the visit row, because a reused visit keeps
 * the catalogue it started with.
 */
export async function startVisit(supabase: Sb, customerId: string, brand: SessionBrand, channel: VisitChannel): Promise<StartedVisit> {
  const { data: visitId, error } = await supabase.rpc('start_customer_visit', { p_customer: customerId, p_brand: brand, p_channel: channel });
  if (error || !visitId) return { ok: false, error: visitLockMessage(error) ?? 'Unable to attend this customer. Please try again.' };
  const { data: visit } = await supabase.from('customer_visits').select('brand_presented').eq('id', visitId as string).maybeSingle();
  return { ok: true, visitId: visitId as string, brand: (visit?.brand_presented as SessionBrand | null) ?? brand };
}

/** Stamps ended_at, which frees the customer for everyone. False = it did not happen. */
export async function closeVisit(visitId: string): Promise<boolean> {
  const supabase = await createClient();
  const { error } = await supabase.rpc('close_customer_visit', { p_visit: visitId });
  if (error) console.error('[visit-lock] close', error.message);
  return !error;
}

/** Sign out and lock, BEFORE the session ends. A failure never blocks signing out: a visit on an ended session is released anyway. */
export async function releaseSessionVisits(supabase: Sb): Promise<void> {
  const { error } = await supabase.rpc('release_session_visits');
  if (error) console.error('[visit-lock] release', error.message);
}

/** For a device whose visit was handed over or taken meanwhile: who has the customer its cookie still names. */
export async function lostVisitMessage(): Promise<string | null> {
  const parsed = decodeVisitCookie((await cookies()).get(VISIT_COOKIE)?.value);
  if (!parsed) return null;
  const lock = (await getVisitLocks([parsed.customerId])).get(parsed.customerId);
  if (!lock) return null;
  return lock.own
    ? 'You already have this customer open on another device. Close it there first.'
    : `${lock.handlerName} is currently assisting this customer. Please request a handover.`;
}
