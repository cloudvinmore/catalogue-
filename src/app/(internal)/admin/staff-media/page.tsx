import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { PillLinks } from '@/components/pill-links';
import { Alert } from '@/components/ui/card';
import { canSubmitStaffRequests } from '@/lib/auth/permissions';
import { listDealerBranding, needsLogo, withLogoUrls } from '@/lib/dealer/branding';
import { logoCount } from '@/lib/pending';
import { requireStaffPhotos } from '@/lib/auth/session';
import { signMediaPaths } from '@/lib/storage-urls';
import { STAFF_AVATAR_BUCKET } from '@/lib/staff-card';
import type { CardQrStyle } from '@/lib/qr/card-qr';
import type { CardPrintPerson } from '@/lib/staff-cards-shared';
import { createClient } from '@/lib/supabase/server';
import { DealerLogos } from './dealer-logos';
import type { ManagerOption } from './new-request-sheet';
import { StaffMediaView, type MediaStaff } from './staff-media-view';

export const metadata: Metadata = { title: 'Staff photos & IDs' };

export default async function StaffMediaPage({ searchParams }: { searchParams: Promise<{ tab?: string; print?: string; qr?: string }> }) {
  // Media rights and the owner. list_staff_for_media and marketing_list_dealer_firms check the same thing again.
  const [profile, { tab, print, qr }] = await Promise.all([requireStaffPhotos(), searchParams]);
  const logos = tab === 'logos';
  const isOwner = profile.role === 'super_admin';
  const initialPrint = print === '1';
  const initialQrStyle: CardQrStyle = qr === 'plain' ? 'plain' : 'logo';
  const supabase = await createClient();
  // On the Staff tab, read only the cached badge count instead of fetching the entire dealer branding roster.
  const firms = logos ? await listDealerBranding() : null;
  const missingLogos = logos ? (firms?.filter(needsLogo).length ?? 0) : await logoCount(supabase).catch(() => 0);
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
        { key: 'logos', label: 'Dealer logos', href: '/admin/staff-media?tab=logos', count: missingLogos },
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
  // Only non-owners submit staff requests; the owner adds staff directly on /admin/employees.
  const canRequest = !isOwner && canSubmitStaffRequests(profile);
  const [{ data, error }, printRes, managers] = await Promise.all([
    supabase.rpc('list_staff_for_media'),
    supabase.rpc('list_staff_for_card_print'),
    canRequest ? supabase.rpc('list_active_managers').then((r) => r.data) : null,
  ]);
  if (error) throw new Error('The staff list could not be loaded.');

  const rows = (data ?? []) as Omit<MediaStaff, 'avatarUrl'>[];
  const urls = await signMediaPaths(STAFF_AVATAR_BUCKET, rows.flatMap((r) => (r.avatar_path ? [r.avatar_path] : [])));
  const staff = rows.map((r) => ({ ...r, avatarUrl: r.avatar_path ? (urls[r.avatar_path] ?? null) : null }));

  // Scoped print-export projection (061). Falls back cleanly if 061 is not yet applied — never leaks hidden phones.
  const rawPrint =
    !printRes.error && Array.isArray(printRes.data)
      ? (printRes.data as Omit<CardPrintPerson, 'avatarUrl'>[])
      : rows.map((r) => ({
          id: r.id,
          employee_code: r.employee_code,
          full_name: r.full_name,
          designation: r.designation,
          department: r.department,
          organisation: r.organisation,
          role: r.role,
          is_active: r.is_active,
          avatar_path: r.avatar_path,
          id_card_token: r.id_card_token,
          card_status: 'ACTIVE' as const,
          card_batch_label: null,
          work_phone: r.show_phone_on_card ? r.phone : null,
          show_phone_on_card: r.show_phone_on_card,
          show_emergency_on_card: false,
          doj: null,
          blood_group: null,
          emergency_phone: null,
          desk_phone: null,
          sensitive_allowed: false,
        }));
  const printStaff: CardPrintPerson[] = rawPrint.map((p) => ({
    ...p,
    avatarUrl: p.avatar_path ? (urls[p.avatar_path] ?? null) : null,
  }));

  return (
    <div className="flex flex-col gap-5">
      {back}
      <StaffMediaView
        tabs={tabs}
        staff={staff}
        printStaff={printStaff}
        managers={(managers ?? []) as ManagerOption[]}
        canRequest={canRequest}
        isOwner={isOwner}
        initialPrint={initialPrint}
        initialQrStyle={initialQrStyle}
      />
    </div>
  );
}
