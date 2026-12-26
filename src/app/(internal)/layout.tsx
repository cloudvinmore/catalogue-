import { Suspense } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { can, isDealerRole, isInternalRole } from '@/lib/auth/roles';
import { canAccess, pendingTabs } from '@/lib/auth/permissions';
import { IdleLock } from '@/components/idle-lock';
import { IdleShowcase } from '@/components/idle-showcase';
import { Flash } from '@/components/flash';
import { DraftKeeper } from '@/components/draft-keeper';
import { OfflineStrip } from '@/components/connection-badge';
import { brandSwitchAllowed, getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { navPlacement, primaryNav } from '@/lib/nav';
import { scheduleSlaSweep } from '@/lib/ops/sla';
import { openDraftSummary } from '@/lib/orders';
import { BrandThemeScope } from '@/components/brand-theme-scope';
import { ShortlistBar, ShortlistProvider, ShortlistSpacer } from '@/components/shortlist';
import { PresentBar } from '@/components/present-bar';
import { NotificationBridge } from '@/components/notification-bridge';
import { BottomNav } from '@/components/nav-links';
import { NavProgress } from '@/components/nav-progress';
import { PendingCountProvider } from '@/components/pending-count';
import { PendingCountSeed } from '@/components/pending-seed';
import { PhotoLinkRecovery } from '@/components/photo-link-recovery';
import { preconnectPhotoHost } from '@/lib/photo-host';
import { PRESENT_EXPIRED_PATH } from '@/lib/present-shared';
import { StaffShield } from '@/components/staff/shield';
import { StaffWatermark, staffWatermarkVars } from '@/components/staff/watermark';
import { TopBar } from '@/components/top-bar';
import { WakeConnection } from '@/components/wake-connection';
import { markPolicy } from '@/lib/staff-marks';
import { cn } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
  preconnectPhotoHost();
  // Independent reads in parallel; the chips RPC returns nothing to a non-internal session anyway.
  const [viewer, brand] = await Promise.all([getViewer(), getBrandView()]);
  // A signed-in dealer is never staff: back to their app, keeping a scanned sticker (/p/<SKU>).
  if (viewer && isDealerRole(viewer.profile.role)) {
    const scanned = (await headers()).get('x-sku-path');
    redirect(scanned ? `/dealer${scanned}` : '/dealer');
  }
  if (!viewer || !isInternalRole(viewer.profile.role)) redirect('/login');
  if (viewer.profile.mustChangePassword) redirect('/change-password');
  const { profile } = viewer;
  scheduleSlaSweep();
  // Every internal login except the owner carries the photo shield and the per-photo marks / references, in the normal shell AND in
  // Present mode (so switching to it is no way round them). The diagonal page watermark is the one mark that steps aside while
  // presenting to a customer (`markPolicy`, both with and without MRP). The tiles that photo marks read are set once, around the page.
  const marks = markPolicy(profile.role, { presenting: viewer.present !== null });
  const marked = marks.shield;
  const markStyle = marked ? staffWatermarkVars(profile) : undefined;
  const scopeClass = cn('min-h-dvh bg-paper transition-colors duration-300', marked && 'staff-guard');
  const canViewCatalogue = canAccess(profile, 'view_catalogue');
  // Shortlist and the idle showcase face a customer: never part of the Digital Marketing workspace.
  const showroom = can(profile, 'showroom');
  // Present mode: the screen faces a customer and is locked to one brand pool. Around the page there is only the present bar (the
  // brand mark, a quiet note, search in that pool, Exit with a password): no dock, customer strip, price switch, shortlist, codes or
  // account menu, and nothing queried for them. A presentation past its signed 4 hours ends the session (fail-closed).
  if (viewer.present) {
    if (viewer.present.expired) redirect(PRESENT_EXPIRED_PATH);
    const presentChips = canViewCatalogue ? await getCategoryChips(viewer.present.brand) : [];
    return (
      <BrandThemeScope view={brand} lockView className={scopeClass}>
        {marked ? <StaffShield /> : null}
        {marks.watermark ? <StaffWatermark profile={profile} /> : null}
        <NavProgress />
        <PhotoLinkRecovery />
        <WakeConnection />
        <PendingCountProvider initial={null}>
          <ShortlistProvider enabled={false}>
            <PresentBar brand={viewer.present.brand} prices={viewer.present.prices} categories={presentChips} expiresAt={viewer.present.expiresAt} />
            <main style={markStyle} className="mx-auto w-full max-w-[1440px] px-4 pt-6 pb-16 md:px-8 md:pt-8 lg:px-12">
              <OfflineStrip />
              <DraftKeeper userId={profile.id} role={profile.role}>
                {children}
              </DraftKeeper>
            </main>
          </ShortlistProvider>
        </PendingCountProvider>
        <Flash />
        <IdleLock userId={profile.id} />
        {/* Presenting: the showcase shows only the locked pool, and a tap lifts it without touching the lock. */}
        {canViewCatalogue ? <IdleShowcase /> : null}
      </BrandThemeScope>
    );
  }
  // Orders badge: items in the active customer's open draft. Only people who create orders reach that query (never Digital Marketing).
  const [categories, draft] = await Promise.all([
    canViewCatalogue ? getCategoryChips(brand) : [],
    canAccess(profile, 'create_orders') && viewer.customer ? openDraftSummary(viewer.customer.customerId) : null,
  ]);
  // The Pending and Bell numbers can take several queries; they stream in after the shell (PendingCountSeed) instead of holding it back.
  const hasPendingList = pendingTabs(profile).length > 0;
  const withBadge = (items: ReturnType<typeof primaryNav>) => items.map((i) => (i.icon === 'orders' && draft?.itemCount ? { ...i, badge: draft.itemCount } : i));
  const main = withBadge(primaryNav(profile));
  const ordersPlacement = can(profile, 'orders') ? navPlacement(profile, '/orders') : 'none';

  return (
    <BrandThemeScope view={brand} lockView={!brandSwitchAllowed(viewer)} className={scopeClass}>
      {marked ? <StaffShield /> : null}
      {marks.watermark ? <StaffWatermark profile={profile} /> : null}
      <NavProgress />
      <PhotoLinkRecovery />
      <WakeConnection />
      <PendingCountProvider initial={hasPendingList ? 0 : null}>
        <Suspense fallback={null}>
          <PendingCountSeed profile={profile} />
        </Suspense>
        <ShortlistProvider enabled={showroom} visitId={viewer.customer?.visitId ?? null}>
          <div style={markStyle} className="flex min-h-dvh flex-col">
            <TopBar profile={profile} categories={categories} priceMode={viewer.priceMode} customer={viewer.customer} brand={brand} draft={draft} ordersPlacement={ordersPlacement} />
            <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-4 pb-[calc(7rem+env(safe-area-inset-bottom))] has-[[data-task-bar=always]]:pb-[calc(10rem+env(safe-area-inset-bottom))] md:px-8 md:pt-6 lg:px-12 lg:pt-8 lg:pb-32">
              <OfflineStrip />
              <DraftKeeper userId={profile.id} role={profile.role}>
                {children}
              </DraftKeeper>
              <ShortlistSpacer />
            </main>
          </div>
          <ShortlistBar
            canQuote={canAccess(profile, 'create_orders') && canAccess(profile, 'manage_customers')}
            customerName={viewer.customer ? viewer.customer.business_name || viewer.customer.full_name : null}
          />
          <BottomNav items={main} />
        </ShortlistProvider>
      </PendingCountProvider>
      <Flash />
      <IdleLock userId={profile.id} />
      <NotificationBridge />
      {showroom ? <IdleShowcase /> : null}
    </BrandThemeScope>
  );
}
