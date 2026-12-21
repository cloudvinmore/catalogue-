import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { requireRole } from '@/lib/auth/session';
import { getDeviceOverview, listDeviceBlocks } from '@/lib/device/owner-reads';
import { shortDay } from '@/lib/device/ua';
import { Alert } from '@/components/ui/card';
import { IOS_INSTALL_NOTE } from '@/components/device-notes';
import { DevicesView, type BlockItem } from './devices-view';

export const metadata: Metadata = { title: 'Devices' };

const REASON = {
  other_device: 'Tried from another device',
  no_key: 'Tried from a browser that is not registered',
  shared_not_allowed: 'Tried from a tablet that was removed',
  unregistered_session: 'Old session ended',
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
      meta: [`bound ${shortDay(d.bound_at)}`, d.last_seen_at ? `seen ${shortDay(d.last_seen_at)}` : null].filter(Boolean).join(' · '),
    }));
  const personal = (overview?.devices ?? []).filter((d) => d.kind === 'personal').length;
  const events: BlockItem[] = blocks.map((b) => ({
    id: b.id,
    who: [b.full_name ?? 'Unknown person', b.employee_code].filter(Boolean).join(', '),
    what: REASON[b.reason],
    uaSummary: b.ua_summary,
    detail: [when.format(new Date(b.created_at)), b.ip_hint, b.portal === 'owner' ? 'owner door' : b.portal === 'dealer' ? 'dealer door' : null].filter(Boolean).join(' · '),
  }));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <PageBackLink href="/admin" label="Admin" />
        <h1 className="page-title">Devices</h1>
        <p className="mt-1.5 text-sm text-pretty text-muted">Each person signs in on one phone or tablet of their own, and on the shared showroom tablets you approve here.</p>
        <p className="mt-1 text-sm text-pretty text-muted">{IOS_INSTALL_NOTE}</p>
      </div>
      {overview ? (
        <DevicesView mode={overview.mode} personalCount={personal} tablets={tablets} events={events} />
      ) : (
        <Alert tone="error">The device lock is not set up in the database yet. Run supabase/migrations/029_single_device_lock.sql in the Supabase SQL Editor, then reload.</Alert>
      )}
    </div>
  );
}
