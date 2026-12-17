import { Suspense } from 'react';
import Link from '@/components/app-link';
import { LogOut, MessageSquareWarning, MonitorPlay } from 'lucide-react';
import { signOut } from '@/app/login/actions';
import { CountBadge } from '@/components/count-badge';
import { AccountMenu } from '@/components/account-menu';
import { ShellMenu } from '@/components/shell-menu';
import { ShortlistCount } from '@/components/shortlist';
import { GlobalSearch } from '@/components/global-search';
import { PresentationControls } from '@/components/presentation-controls';
import { PhoneOrderSheet } from '@/components/phone-order-sheet';
import { ConnectionBadge } from '@/components/connection-badge';
import { PendingButton } from '@/components/pending-count';
import { canAccess, ownDealersOnly, pendingTabs, sharesOwnCard } from '@/lib/auth/permissions';
import { canOpen, type NavItem } from '@/lib/nav';
import { can } from '@/lib/auth/roles';
import { TopBarMark } from '@/components/top-bar-mark';
import { parseBrandView, type CategoryChip, type PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * 56px glass header (photos scrolling beneath soften into colour), the same on every screen size: brand mark on the left; on the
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
  complaintCount = null,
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
  /** Open complaints waiting on this person; null = no complaint work (no button). */
  complaintCount?: number | null;
}) {
  // Everyone with a queue sees its count up here as well as on the dock tab.
  const pendingButton = pendingTabs(profile).length > 0;
  // Everyone with complaint work has the Complaints button and its count, beside Pending when they have that too.
  const ownOnly = ownDealersOnly(profile);
  const complaintButton = complaintCount !== null;
  const sixControls = pendingButton || complaintButton;
  const showroom = can(profile, 'showroom'); // kiosk and Present mode: never Digital Marketing
  return (
    <header className="glass sticky top-0 z-30 border-b border-line/70 transition-colors duration-300">
      <div
        className={cn(
          'mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 md:px-8 lg:px-12',
          sixControls && 'max-[439px]:gap-1 max-[439px]:px-3',
        )}
      >
        <div className={cn('min-w-0 overflow-hidden', sixControls && 'topbar-mark-compact')}>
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
        <div
          className={cn(
            'flex shrink-0 items-center gap-0.5 sm:gap-1',
            // A phone has no room for Pending, Complaints and the phone-order icon: the icon gives way (Home has the same search).
            'max-[519px]:[&:has(>[data-pending]):has(>[data-complaints])>[data-phone-order]]:hidden',
            sixControls &&
              'max-[439px]:gap-0 max-[439px]:[&>a]:w-10 max-[439px]:[&>button]:w-10 max-[439px]:[&>div>button]:w-10 max-[439px]:[&>div>button]:min-w-10 max-[439px]:[&>div>button]:px-0 max-[439px]:[&>form>button]:w-10',
          )}
        >
          <ConnectionBadge />
          {pendingButton ? <PendingButton hideWhenEmpty={ownOnly} /> : null}
          {complaintButton ? (
            <Link
              data-complaints
              href="/complaints"
              aria-label={complaintCount ? `Complaints, ${complaintCount} waiting` : 'Complaints'}
              title="Complaints"
              className={cn(
                'press-sm relative flex size-11 shrink-0 items-center justify-center gap-1.5 rounded-full text-sm font-semibold text-ink-2 transition-colors hover:text-ink',
                // Beside Pending the full pill waits for 1024px, or a tablet's bar would clip the mark; until then the label sits under the icon.
                pendingButton
                  ? 'md:max-lg:w-auto md:max-lg:min-w-11 md:max-lg:flex-col md:max-lg:gap-0.5 md:max-lg:px-1 lg:w-auto lg:border lg:border-line lg:bg-surface/70 lg:px-3.5 lg:hover:border-line-strong'
                  : 'sm:w-auto sm:border sm:border-line sm:bg-surface/70 sm:px-3.5 sm:hover:border-line-strong',
              )}
            >
              <MessageSquareWarning className="size-[18px]" strokeWidth={1.8} aria-hidden />
              <span className={cn('hidden', pendingButton ? 'text-[10px] leading-none font-medium md:inline lg:text-sm lg:leading-5 lg:font-semibold' : 'sm:inline')}>Complaints</span>
              {complaintCount ? (
                <span aria-hidden className={cn('absolute top-0.5 right-0 flex', pendingButton ? 'lg:static' : 'sm:static')}>
                  <CountBadge n={complaintCount} className={cn('ring-2 ring-surface', pendingButton ? 'lg:ring-0' : 'sm:ring-0')} />
                </span>
              ) : null}
            </Link>
          ) : null}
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
          {/* Present mode never renders this bar (PresentBar instead), so the card is never offered there. */}
          <AccountMenu avatarUrl={profile.avatarUrl} fullName={profile.full_name} role={ROLE_LABEL[profile.role]} department={profile.department} showCard={sharesOwnCard(profile)} />
          <form action={signOut}>
            <button type="submit" aria-label="Sign out" title="Sign out" className="press-sm flex size-11 items-center justify-center rounded-full text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink md:w-auto md:min-w-11 md:flex-col md:gap-0.5 md:px-1">
              <LogOut className="size-[18px]" strokeWidth={1.8} aria-hidden />
              <span aria-hidden className="hidden text-[10px] leading-none font-medium whitespace-nowrap md:block">Sign out</span>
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
