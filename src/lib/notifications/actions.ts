'use server';

import { z } from 'zod';
import { authorize, authorizeDealer, getSessionProfile } from '@/lib/auth/session';
import { isDealerRole } from '@/lib/auth/roles';
import { dealerComplaintsOpen } from '@/lib/dealer/features';
import { dealerQueues, offDockTotal, recentAlerts, staffQueues } from '@/lib/notifications/inbox';
import type { Inbox } from '@/lib/notifications/shared';
import { getPresentMode } from '@/lib/present';
import { createClient } from '@/lib/supabase/server';
import { INTERNAL_ROLES } from '@/lib/types';

const NOT_LOADED = 'Unable to load your notifications. Check your connection and try again.';

/** The Bell, read when it is opened and never before. No input: everything comes from the signed-in person. */
export async function loadInbox(): Promise<{ ok: true; inbox: Inbox } | { ok: false; error: string }> {
  const current = await getSessionProfile();
  const dealer = !!current && isDealerRole(current.role);
  const auth = dealer ? await authorizeDealer() : await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  const { profile } = auth;
  // A presented screen faces a customer: alerts name firms and tickets.
  if (!dealer && (await getPresentMode(profile.id))) return { ok: false, error: 'Not available while presenting.' };
  if (dealer && !(await dealerComplaintsOpen())) return { ok: true, inbox: { queues: [], alerts: [], unread: 0, offDock: 0 } };

  const [queues, recent] = await Promise.all([dealer ? dealerQueues() : staffQueues(profile), recentAlerts(profile.id, dealer ? null : profile)]);
  if (!recent) return { ok: false, error: NOT_LOADED };
  return {
    ok: true,
    inbox: {
      queues: queues.map(({ key, label, detail, href, count }) => ({ key, label, detail, href, count })),
      alerts: recent.alerts,
      unread: recent.unread,
      offDock: offDockTotal(queues),
    },
  };
}

/** Sets read_at on the person's own unread alerts and says how many changed. Their own session: row security keeps it to their rows. */
async function markRead(match: { id?: string; entity_id?: string }): Promise<number> {
  const profile = await getSessionProfile();
  if (!profile) return 0;
  let query = (await createClient()).from('user_notifications').update({ read_at: new Date().toISOString() }).eq('profile_id', profile.id).is('read_at', null);
  for (const [column, value] of Object.entries(match)) query = query.eq(column, value);
  const { data, error } = await query.select('id');
  if (error) console.error('[notify] mark read', error.message);
  return data?.length ?? 0;
}

/** Opening a complaint reads its alerts. */
export async function markNotificationsRead(entityId: string): Promise<number> {
  return z.string().uuid().safeParse(entityId).success ? markRead({ entity_id: entityId }) : 0;
}

/** Tapping one alert in the Bell. */
export async function markAlertRead(id: string): Promise<number> {
  return z.string().uuid().safeParse(id).success ? markRead({ id }) : 0;
}

export async function markAllAlertsRead(): Promise<number> {
  return markRead({});
}
