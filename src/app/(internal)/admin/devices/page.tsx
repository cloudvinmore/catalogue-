import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { requireRole } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { getDeviceOverview, listDeviceBlocks } from '@/lib/device/owner-reads';
import { shortDay } from '@/lib/device/ua';
import { Alert } from '@/components/ui/card';
import { DevicesView, type BlockItem } from './devices-view';

export const metadata: Metadata = { title: 'Devices' };

const REASON = {
  other_device: 'Tried from another phone or computer',
  no_key: 'Tried from a new device',
  shared_not_allowed: 'Tried from a tablet that was removed',
  unregistered_session: 'Signed out of the old device',
} as const;

const when = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export default async function DevicesPage() {
  // Owner only: the /admin layout also admits catalogue editors, so this page checks for itself (middleware does too).
  await requireRole(['super_admin']);
  const [overview, blocks] = await Promise.all([getDeviceOverview(), listDeviceBlocks(30)]);

  const tablets = (overview?.devices ?? [])
    .filter((d) => d.kind === 'shared')
    .map((d) => ({
      id: d.id,
      label: d.label ?? 'Showroom tablet',
      uaSummary: d.ua_summary,
      meta: d.last_seen_at ? `Last used ${shortDay(d.last_seen_at)}` : `Added ${shortDay(d.bound_at)}`,
    }));
  const personal = (overview?.devices ?? []).filter((d) => d.kind === 'personal').length;
  // The log keeps the ID that was typed; the name behind it comes from the owner's own read of the directory.
  const unnamed = [...new Set(blocks.flatMap((b) => (b.employee_code && !b.full_name ? [b.employee_code] : [])))];
  const { data: people } = unnamed.length ? await (await createClient()).from('profiles').select('employee_code, full_name').in('employee_code', unnamed) : { data: [] };
  const nameOf = new Map((people ?? []).map((p) => [p.employee_code as string, p.full_name as string]));

  // Tries of the same kind, one after another, are one row: newest first, so the first of a run is the latest.
  const events: BlockItem[] = [];
  let last = '';
  for (const b of blocks) {
    const key = [b.employee_code, b.reason, b.portal, b.ua_summary].join('|');
    if (key === last) {
      const row = events[events.length - 1];
      row.tries += 1;
      continue;
    }
    last = key;
    const name = b.full_name ?? (b.employee_code ? nameOf.get(b.employee_code) : undefined);
    events.push({
      id: b.id,
      who: name ? `Someone using ${name}’s ID${b.employee_code ? ` (${b.employee_code})` : ''}` : b.employee_code ? `Someone using the ID ${b.employee_code}` : 'Someone with an unknown ID',
      what: REASON[b.reason],
      tries: 1,
      uaSummary: b.ua_summary,
      detail: [when.format(new Date(b.created_at)), b.portal === 'owner' ? 'Owner sign-in' : b.portal === 'dealer' ? 'Dealer sign-in' : null].filter(Boolean).join(', '),
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4 pb-24 lg:pb-10">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">Devices</h1>
        <p className="mt-1.5 text-sm text-pretty text-muted">Which phones and tablets people may sign in on.</p>
      </div>
      {overview ? (
        <DevicesView mode={overview.mode} personalCount={personal} tablets={tablets} events={events} />
      ) : (
        <Alert tone="error">This feature is awaiting a system update. Contact technical support.</Alert>
      )}
    </div>
  );
}
