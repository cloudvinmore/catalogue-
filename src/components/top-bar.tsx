import { Suspense } from 'react';
import Link from 'next/link';
import { LogOut, MonitorPlay } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { AccountMenu } from '@/components/account-menu';
import { BackButton } from '@/components/back-button';
import { ShellMenu } from '@/components/shell-menu';
import { ShortlistCount } from '@/components/shortlist';
import { GlobalSearch } from '@/components/global-search';
import { PresentationControls } from '@/components/presentation-controls';
import { PhoneOrderSheet } from '@/components/phone-order-sheet';
import { ConnectionBadge } from '@/components/connection-badge';
import { PendingButton } from '@/components/pending-count';
import { canAccess, pendingTabs } from '@/lib/auth/permissions';
import { canOpen, type NavItem } from '@/lib/nav';
import { can } from '@/lib/auth/roles';
import { TopBarMark } from '@/components/top-bar-mark';
import { parseBrandView, type CategoryChip, type PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 56px glass header (photos scrolling beneath soften into colour), the same on every screen size: on the left the Back button
 * (every screen but Home) and the brand mark, which gives way to Back where both cannot fit (a narrow phone); on the
 * right, Pending (for everyone with a queue), phone order, Search, the More / Manage menu (pages the dock has no room for),
 * the account menu and a one-tap Sign out. With Pending there are six controls: below 440px they narrow to 40px (still 44px
 * tall) and the mark shrinks, so nothing overflows at 375px.
 * The brand mark alone carries the VESLA / Wonderwud identity. When a customer visit is active, the slim customer strip sits below.
 */
export function TopBar({
  profile,
  categories,
  priceMode,
  customer,
  brand,
  draftCount = 0,
  ordersPlacement = null,
  more = [],
  manage = [],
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
  /** The top-bar menu's two groups (sideExtraNav, manageNav). */
  more?: NavItem[];
  manage?: NavItem[];
}) {
  // Everyone with a queue sees its count up here as well as on the dock tab.
  const pendingButton = pendingTabs(profile).length > 0;
  const showroom = can(profile, 'showroom'); // kiosk and Present mode: never Digital Marketing
  return (
    <header className="glass sticky top-0 z-30 border-b border-line/70 transition-colors duration-300">
      <div
        className={cn(
          'mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 md:px-8 lg:px-12',
          pendingButton && 'max-[439px]:gap-1 max-[439px]:px-3',
        )}
      >
        <div className="@container/lead flex min-w-0 flex-1 items-center">
          <BackButton />
          <div className={cn('back-yields min-w-0 overflow-hidden', pendingButton && 'topbar-mark-compact')}>
            <Suspense
              fallback={
                <Link href="/" translate="no" className="font-wordmark inline-flex h-11 items-center pl-[0.2em] text-[18px] text-ink max-[439px]:pl-0 max-[439px]:text-[15px] max-[439px]:tracking-[0.14em]" aria-label="INDFURN home">
                  INDFURN
                </Link>
              }
            >
              <TopBarMark view={brand} />
            </Suspense>
          </div>
        </div>
        <div
          className={cn(
            'flex shrink-0 items-center gap-0.5 sm:gap-1',
            pendingButton &&
              'max-[439px]:gap-0 max-[439px]:[&>a]:w-10 max-[439px]:[&>button]:w-10 max-[439px]:[&>div>button]:w-10 max-[439px]:[&>div>button]:min-w-10 max-[439px]:[&>div>button]:px-0 max-[439px]:[&>form>button]:w-10',
          )}
        >
          <ConnectionBadge />
          {pendingButton ? <PendingButton /> : null}
          {canAccess(profile, 'manage_customers') ? <PhoneOrderSheet canOpenOrders={canOpen(profile, '/orders')} canCreateOrders={canAccess(profile, 'create_orders')} /> : null}
          {profile.permissions.view_catalogue ? <GlobalSearch categories={categories} /> : null}
          <ShortlistCount />
          {/* Tablets and wider: one tap to the showroom display. Phones use the menu or Home (no room up here). */}
          {showroom ? (
            <Link href="/kiosk" aria-label="Showroom Kiosk" title="Showroom Kiosk" className="press-sm hidden size-11 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink md:flex">
              <MonitorPlay className="size-[18px]" strokeWidth={1.8} aria-hidden />
            </Link>
          ) : null}
          <ShellMenu
            more={more}
            manage={manage}
            kiosk={showroom}
            present={showroom && canAccess(profile, 'view_mrp')}
            presentPool={parseBrandView(brand) ?? 'BOTH'}
            poolFixed={customer !== null}
          />
          <AccountMenu avatarUrl={profile.avatarUrl} fullName={profile.full_name} role={ROLE_LABEL[profile.role]} department={profile.department} />
          <form action={signOut}>
            <button type="submit" aria-label="Sign out" title="Sign out" className="press-sm flex size-11 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink">
              <LogOut className="size-[18px]" strokeWidth={1.8} aria-hidden />
            </button>
          </form>
        </div>
      </div>
      {priceMode && customer ? (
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
