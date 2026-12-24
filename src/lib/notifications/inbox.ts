import 'server-only';
import { cache } from 'react';
import { canAccess, isGraphics, isOpsStaff, ownDealersOnly, pendingTabs } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/roles';
import { getComplaintCounts } from '@/lib/complaints/queue';
import { dealerPickupTokens } from '@/lib/dealer/pickup-tokens';
import { countBlockedSignInsToday } from '@/lib/device/owner-reads';
import { istDay, formatDay, formatDayShort } from '@/lib/ist-date';
import { canOpen } from '@/lib/nav';
import type { BellState, InboxAlert, InboxQueue } from '@/lib/notifications/shared';
import { loadOpsWork } from '@/lib/ops/work';
import { getPendingCounts, sharedNumber } from '@/lib/pending';
import { countedSummary } from '@/lib/pending-shared';
import { createClient } from '@/lib/supabase/server';
import type { SessionProfile } from '@/lib/types';

/*
 * What the Bell reads, always with the caller's own session so row security decides. Nothing here selects a price. A count that
 * fails is nothing waiting: the Bell must never take a page down.
 */

type Queue = InboxQueue & {
  /** True when the dock carries no number for it, so the Bell's badge does. */
  offDock: boolean;
};

async function unreadAlerts(profileId: string): Promise<number> {
  const { count, error } = await (await createClient())
    .from('user_notifications')
    .select('id', { count: 'exact', head: true })
    .eq('profile_id', profileId)
    .is('read_at', null);
  if (error) console.error('[bell] unread', error.message);
  return count ?? 0;
}

/** The owner only. Kept five minutes: the badge is re-read every minute and this needs the whole device list. */
async function blockedSignIns() {
  const supabase = await createClient();
  return sharedNumber('blocked-sign-ins', 300, () => countBlockedSignInsToday(supabase));
}

/**
 * Rows the owner, a manager or a salesperson has waiting, in the order people act on them. An approver's dealers and complaints
 * are part of the Pending number too: they get their own rows (the direct way there), are taken out of the Pending row so nothing
 * is listed twice, and add nothing to the badge while the dock carries that number.
 */
export const staffQueues = cache(async (profile: SessionProfile): Promise<Queue[]> => {
  if (isOpsStaff(profile)) {
    // Only what this person must finish: the same count as their Home and task list. Alerts about other teams' steps are news.
    const work = await loadOpsWork(profile).catch(() => null);
    return work?.todo ? [{ key: 'tasks', label: work.todo === 1 ? '1 task to do' : `${work.todo} tasks to do`, detail: work.urgent ? `${work.urgent} urgent` : 'Open your task list', href: '/ops/jobs', count: work.todo, offDock: true }] : [];
  }
  const tabs = pendingTabs(profile);
  // A salesperson's own dealer approvals (043) are on no dock tab: the Bell is the way in.
  const ownOnly = ownDealersOnly(profile);
  const dockHasPending = tabs.length > 0 && !ownOnly;
  const [counts, complaints, blocked] = await Promise.all([
    tabs.length ? getPendingCounts(profile).catch(() => null) : null,
    can(profile, 'complaints') ? getComplaintCounts().catch(() => null) : null,
    profile.role === 'super_admin' ? blockedSignIns().catch(() => null) : null,
  ]);

  // What has its own row below. For an approver these are inside the Pending total as well.
  const inPendingComplaints = !!counts && dockHasPending && tabs.includes('complaints');
  const complaintRows = !canAccess(profile, 'manage_customers') ? 0 : inPendingComplaints ? counts.complaints : complaints ? complaints.to_answer : 0;
  const dealers = counts ? counts.dealerApprovals + counts.dealerStaff : 0;

  const queues: Queue[] = [];
  if (counts && !ownOnly) {
    const rest = { ...counts, dealerApprovals: 0, dealerStaff: 0, complaints: inPendingComplaints && complaintRows ? 0 : counts.complaints };
    const count = counts.total - dealers - (counts.complaints - rest.complaints);
    if (count > 0) queues.push({ key: 'pending', label: 'Pending', detail: countedSummary(rest, isGraphics(profile)).join(', '), href: '/pending', count, offDock: !dockHasPending });
  }
  if (complaintRows) {
    queues.push({ key: 'complaints', label: 'Complaints', detail: inPendingComplaints ? 'Waiting for your answer' : 'Waiting for you to check', href: inPendingComplaints ? '/pending?tab=complaints' : '/complaints', count: complaintRows, offDock: !inPendingComplaints });
  }
  if (dealers) {
    queues.push({ key: 'dealers', label: 'Dealer approvals', detail: ownOnly ? 'Awaiting your approval' : 'Awaiting approval', href: '/pending?tab=dealers', count: dealers, offDock: !dockHasPending });
  }
  if (blocked?.count) {
    queues.push({
      key: 'blocked',
      label: blocked.mode === 'audit' ? 'Sign-ins from new devices today' : 'Blocked sign-ins today',
      detail: blocked.mode === 'audit' ? 'Signed in anyway: the device lock is only watching' : 'Stopped by the device lock',
      href: '/admin/devices',
      count: blocked.count,
      offDock: true,
    });
  }
  return queues;
});

/** The dealer's rows. Only asked while complaints are open for the firm (the header has no Bell otherwise). */
export async function dealerQueues(): Promise<Queue[]> {
  const supabase = await createClient();
  const [pickups, open] = await Promise.all([
    dealerPickupTokens(),
    supabase.from('dealer_complaints').select('id', { count: 'exact', head: true }).not('status', 'in', '(CLOSED,REJECTED)'),
  ]);
  const queues: Queue[] = [];
  if (pickups.size) {
    const [first] = pickups.keys();
    queues.push({ key: 'pickup', label: 'Pickup QR ready', detail: 'Present this to the INDFURN driver', href: pickups.size === 1 ? `/dealer/complaints/${first}` : '/dealer/complaints', count: pickups.size, offDock: true });
  }
  // Always there: for the firm's own login this is the header's way to its complaints (the dock holds Team).
  queues.push({ key: 'complaints', label: 'Complaints', detail: open.count ? `${open.count} open` : 'Register or follow a complaint', href: '/dealer/complaints', count: 0, offDock: false });
  return queues;
}

export const offDockTotal = (queues: Queue[]) => queues.reduce((n, q) => n + (q.offDock ? q.count : 0), 0);

/** The staff Bell: `due` (the red number) is what waits where the dock shows no number; `unread` alerts only light a calm dot. */
export async function staffBellCount(profile: SessionProfile): Promise<BellState> {
  const [unread, queues] = await Promise.all([unreadAlerts(profile.id), staffQueues(profile).catch(() => [])]);
  return { due: offDockTotal(queues), unread };
}

/** The dealer Bell: pickup codes waiting to be shown, and unread alerts. Never reads a code into the page. */
export async function dealerBellCount(profileId: string): Promise<BellState> {
  const [unread, pickups] = await Promise.all([unreadAlerts(profileId), dealerPickupTokens()]);
  return { due: pickups.size, unread };
}

const TIME = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });

type AlertRow = { id: string; title: string; body: string; href: string; created_at: string; read_at: string | null };

/** The last 30 alerts whose work is not finished (065). Before 065 the column is missing, and the list is what it always was. */
async function alertRows(profileId: string) {
  const supabase = await createClient();
  const list = () => supabase.from('user_notifications').select('id, title, body, href, created_at, read_at').eq('profile_id', profileId);
  const current = await list().is('resolved_at', null).order('created_at', { ascending: false }).limit(30);
  if (current.error?.code !== '42703' && current.error?.code !== 'PGRST204') return current;
  return list().order('created_at', { ascending: false }).limit(30);
}

/** The last 30 alerts and the number still unread. `profile` is given for staff, whose links are checked against their switches. */
export async function recentAlerts(profileId: string, profile: SessionProfile | null): Promise<{ alerts: InboxAlert[]; unread: number } | null> {
  const [{ data, error }, unread] = await Promise.all([
    alertRows(profileId),
    unreadAlerts(profileId),
  ]);
  if (error) {
    console.error('[bell] alerts', error.message);
    return null;
  }
  const today = istDay();
  // The same words about the same thing are one row, the newest.
  const seen = new Set<string>();
  const rows = ((data ?? []) as AlertRow[]).filter((r) => {
    const key = JSON.stringify([r.title, r.body, r.href]);
    return !seen.has(key) && !!seen.add(key);
  });
  return {
    unread,
    alerts: rows.map((r) => {
      const at = new Date(r.created_at);
      const day = istDay(at);
      return {
        id: r.id,
        title: r.title,
        body: r.body,
        href: !profile || canOpen(profile, r.href) ? r.href : null,
        when: `${day.slice(0, 4) === today.slice(0, 4) ? formatDayShort(day) : formatDay(day)}, ${TIME.format(at)}`,
        today: day === today,
        unread: !r.read_at,
      };
    }),
  };
}
