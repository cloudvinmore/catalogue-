import { Suspense } from 'react';
import Link from 'next/link';
import { AccountMenu } from '@/components/account-menu';
import { GlobalSearch } from '@/components/global-search';
import { PresentationControls } from '@/components/presentation-controls';
import { PresentEntry } from '@/components/present-entry';
import { PhoneOrderSheet } from '@/components/phone-order-sheet';
import { canAccess } from '@/lib/auth/permissions';
import { canOpen } from '@/lib/nav';
import { TopBarMark } from '@/components/top-bar-mark';
import type { CategoryChip, PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';

/**
 * 56px header: brand mark on the left, Search and the account button on the right. Scan lives in the bottom bar / sidebar and
 * Appearance in the account menu (phones, tablets) or the sidebar footer (1024px+), so neither is repeated here. When a customer
 * visit is active, the slim customer strip sits directly below.
 */
export function TopBar({
  profile,
  categories,
  priceMode,
  customer,
  brand,
  draftCount = 0,
  ordersPlacement = null,
  presenting = false,
}: {
  profile: SessionProfile;
  categories: CategoryChip[];
  priceMode: PriceMode | null;
  customer: ActiveCustomer | null;
  brand: string;
  priceLocked: boolean;
  draftCount?: number;
  /** Where Orders already sits in the nav ('bar', 'side' or null); the customer strip only links it where the nav does not. */
  ordersPlacement?: 'bar' | 'side' | null | 'none';
  /** Customer view: only the brand mark stays. */
  presenting?: boolean;
}) {
  // Customer view is for the people who present: sales (they attend customers) and the owner. Never warehouse (no prices).
  const canPresent = canAccess(profile, 'view_mrp') && (profile.role === 'super_admin' || canAccess(profile, 'manage_customers'));
  return (
    <header className="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md transition-colors duration-300">
      <div className="brand-signature-bar hidden h-[2px] w-full bg-gradient-to-r from-primary via-gold to-primary/40" aria-hidden />
      <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between gap-3 px-4 md:px-8 lg:px-10">
        <Suspense
          fallback={
            <Link href="/" translate="no" className="font-display text-xl font-bold tracking-[-0.04em] lowercase text-ink lg:invisible" aria-label="INDFURN home">
              indfurn.
            </Link>
          }
        >
          <TopBarMark view={brand} />
        </Suspense>
        <div className="flex items-center gap-1">
          {presenting ? null : (
            <>
              {canAccess(profile, 'manage_customers') ? <PhoneOrderSheet variant="icon" canOpenOrders={canOpen(profile, '/orders')} /> : null}
              {canPresent ? <PresentEntry /> : null}
              {profile.permissions.view_catalogue ? <GlobalSearch categories={categories} /> : null}
              <div className="lg:hidden">
                <AccountMenu fullName={profile.full_name} role={ROLE_LABEL[profile.role]} department={profile.department} />
              </div>
            </>
          )}
        </div>
      </div>
      {!presenting && priceMode && customer ? (
        <PresentationControls
          customer={customer}
          brand={brand}
          draftCount={draftCount}
          ordersPlacement={ordersPlacement}
          canOpenCustomers={canOpen(profile, '/customers')}
          canOpenOrders={canOpen(profile, '/orders')}
          canHandOver={canAccess(profile, 'manage_customers')}
        />
      ) : null}
    </header>
  );
}
