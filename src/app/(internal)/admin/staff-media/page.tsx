import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { PillLinks } from '@/components/pill-links';
import { Alert } from '@/components/ui/card';
import { canSubmitStaffRequests } from '@/lib/auth/permissions';
import { listDealerBranding, needsLogo, withLogoUrls } from '@/lib/dealer/branding';
import { requireStaffPhotos } from '@/lib/auth/session';
import { signMediaPaths } from '@/lib/storage-urls';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import { createClient } from '@/lib/supabase/server';
import { DealerLogos } from './dealer-logos';
import type { ManagerOption } from './new-request-sheet';
import { StaffMediaView, type MediaStaff } from './staff-media-view';

export const metadata: Metadata = { title: 'Staff photos & IDs' };

export default async function StaffMediaPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  // Media rights and the owner. list_staff_for_media and marketing_list_dealer_firms check the same thing again.
  const [profile, { tab }] = await Promise.all([requireStaffPhotos(), searchParams]);
  const firms = await listDealerBranding();
  const logos = tab === 'logos';
  // The owner reaches this from the /admin hub; for media people it is a dock tab or a menu page, so it has no parent.
  const back = profile.role === 'super_admin' ? <div className="-mb-3"><PageBackLink href="/admin" label="Admin" /></div> : null;
  const tabs = (
    <PillLinks
      variant="segmented"
      label="Photos of"
      layoutId="studio-tab"
      current={logos ? 'logos' : 'staff'}
      items={[
        { key: 'staff', label: 'Staff', href: '/admin/staff-media' },
        { key: 'logos', label: 'Dealer logos', href: '/admin/staff-media?tab=logos', count: firms?.filter(needsLogo).length ?? 0 },
      ]}
    />
  );
  if (logos) {
    return (
      <div className="flex flex-col gap-5 pb-24 lg:pb-10">
        {back}
        <h1 className="page-title">Dealer logos</h1>
        {tabs}
        {firms ? <DealerLogos firms={await withLogoUrls(firms)} /> : <Alert tone="error">Unable to load the dealer firms. Please try again.</Alert>}
      </div>
    );
  }
  const canRequest = canSubmitStaffRequests(profile);
  const supabase = await createClient();
  const [{ data, error }, managers] = await Promise.all([
    supabase.rpc('list_staff_for_media'),
    canRequest ? supabase.rpc('list_active_managers').then((r) => r.data) : null,
  ]);
  if (error) throw new Error('The staff list could not be loaded.');

  const rows = (data ?? []) as Omit<MediaStaff, 'avatarUrl'>[];
  const urls = await signMediaPaths(STAFF_AVATAR_BUCKET, rows.flatMap((r) => (r.avatar_path ? [r.avatar_path] : [])));
  const staff = rows.map((r) => ({ ...r, avatarUrl: r.avatar_path ? (urls[r.avatar_path] ?? null) : null }));

  return (
    <div className="flex flex-col gap-5">
      {back}
      <StaffMediaView tabs={tabs} staff={staff} managers={(managers ?? []) as ManagerOption[]} canRequest={canRequest} />
    </div>
  );
}
