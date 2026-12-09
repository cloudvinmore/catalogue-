import { Suspense } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { can, isDealerRole, isInternalRole } from '@/lib/auth/roles';
import { canAccess, pendingTabs } from '@/lib/auth/permissions';
import { IdleLock } from '@/components/idle-lock';
import { AutoKiosk } from '@/components/auto-kiosk';
import { Flash } from '@/components/flash';
import { DraftKeeper } from '@/components/draft-keeper';
import { OfflineStrip } from '@/components/connection-badge';
import { brandSplitAllowed, getBrandView, getCategoryChips, getViewer } from '@/lib/catalogue';
import { manageNav, navPlacement, primaryNav, sideExtraNav } from '@/lib/nav';
import { draftItemCount } from '@/lib/orders';
import { BrandThemeScope } from '@/components/brand-theme-scope';
import { ShortlistBar, ShortlistProvider, ShortlistSpacer } from '@/components/shortlist';
import { StopPresenting } from '@/components/stop-presenting';
import { TopBarMark } from '@/components/top-bar-mark';
import { BottomNav } from '@/components/nav-links';
import { NavProgress } from '@/components/nav-progress';
import { PasskeyPrompt } from '@/components/passkey-prompt';
import { PendingCountProvider } from '@/components/pending-count';
import { getPendingCounts } from '@/lib/pending';
import { TopBar } from '@/components/top-bar';

export const dynamic = 'force-dynamic';

export default async function InternalLayout({ children }: { children: React.ReactNode }) {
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
  const canViewCatalogue = canAccess(profile, 'view_catalogue');
  // Present mode: the screen faces a customer. Only the brand mark and "Stop presenting" around the page: no dock, customer
  // strip, search, shortlist or counts (and nothing queried for them).
  if (viewer.present) {
    return (
      <BrandThemeScope view={brand} lockView={!brandSplitAllowed(viewer)} className="min-h-dvh bg-paper transition-colors duration-300">
        <NavProgress />
        <PendingCountProvider initial={null}>
          <ShortlistProvider enabled={false}>
            <header className="glass sticky top-0 z-30 border-b border-line/70">
              <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 md:px-8 lg:px-12">
                <div className="min-w-0 overflow-hidden">
                  <Suspense fallback={null}>
                    <TopBarMark view={brand} />
                  </Suspense>
                </div>
                <StopPresenting />
              </div>
            </header>
            <main className="mx-auto w-full max-w-[1440px] px-4 pt-6 pb-16 md:px-8 md:pt-8 lg:px-12">
              <OfflineStrip />
              <DraftKeeper userId={profile.id} ownerDoor={profile.role === 'super_admin'}>
                {children}
              </DraftKeeper>
            </main>
          </ShortlistProvider>
        </PendingCountProvider>
        <Flash />
        <IdleLock userId={profile.id} />
      </BrandThemeScope>
    );
  }
  // Orders badge: items in the active customer's open draft. Only people who create orders reach that query (never Digital Marketing).
  const [categories, draftCount, pending] = await Promise.all([
    canViewCatalogue ? getCategoryChips(brand) : [],
    canAccess(profile, 'create_orders') && viewer.customer ? draftItemCount(viewer.customer.customerId) : 0,
    pendingTabs(profile).length ? getPendingCounts(profile) : null,
  ]);
  const withBadge = (items: ReturnType<typeof primaryNav>) => items.map((i) => (i.icon === 'orders' && draftCount ? { ...i, badge: draftCount } : i));
  const main = withBadge(primaryNav(profile));
  // Everything the five-tab dock has no room for goes in the top bar's More / Manage menu (every screen size; no sidebar).
  const more = sideExtraNav(profile);
  const manage = manageNav(profile);
  const ordersPlacement = can(profile, 'orders') ? navPlacement(profile, '/orders') : 'none';

  return (
    <BrandThemeScope view={brand} lockView={!brandSplitAllowed(viewer)} className="min-h-dvh bg-paper transition-colors duration-300">
      <NavProgress />
      <PendingCountProvider initial={pending ? pending.total : null}>
        <ShortlistProvider enabled={canViewCatalogue}>
          <div className="flex min-h-dvh flex-col">
            <TopBar profile={profile} categories={categories} priceMode={viewer.priceMode} customer={viewer.customer} brand={brand} priceLocked={viewer.priceLocked} draftCount={draftCount} ordersPlacement={ordersPlacement} more={more} manage={manage} />
            <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 pt-6 pb-[calc(7rem+env(safe-area-inset-bottom))] md:px-8 md:pt-8 lg:px-12 lg:pb-32">
              <OfflineStrip />
              <PasskeyPrompt userId={profile.id} />
              <DraftKeeper userId={profile.id} ownerDoor={profile.role === 'super_admin'}>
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
      {canViewCatalogue ? <AutoKiosk /> : null}
    </BrandThemeScope>
  );
}
