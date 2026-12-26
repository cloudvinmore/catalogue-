import { AccountLink } from '@/components/account-link';
import { AlertsBell } from '@/components/alerts-bell';
import { ShortlistCount } from '@/components/shortlist';
import { UnifiedSearch } from '@/components/unified-search';
import { PresentationControls } from '@/components/presentation-controls';
import { ConnectionBadge } from '@/components/connection-badge';
import { canAccess, canHandleReturnPickup, isOpsDriver } from '@/lib/auth/permissions';
import { canOpen, searchRights, workspaceGroups } from '@/lib/nav';
import { alertScope } from '@/lib/notifications/scope';
import { BrandMark } from '@/components/top-bar-mark';
import { WorkspaceButton } from '@/components/workspace-button';
import type { CategoryChip, PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';
import type { SessionProfile } from '@/lib/types';

/**
 * 56px glass header (photos scrolling beneath soften into colour), the same on every screen size: the brand mark on the left; on the
 * right only Search (left out on screens with their own, see UnifiedSearch), the shortlist button while something is on it, the Bell
 * (notifications and whatever is waiting), the Workspace 4-box button (hidden when empty) and the round portrait, a link to Settings.
 * Present and the slideshow never render this bar. The mark is always INDFURN: the catalogue's own heading carries the brand. When a customer
 * visit is active, the slim customer strip sits below.
 */
export function TopBar({
  profile,
  categories,
  priceMode,
  customer,
  brand,
  draft = null,
  ordersPlacement = null,
}: {
  profile: SessionProfile;
  categories: CategoryChip[];
  priceMode: PriceMode | null;
  customer: ActiveCustomer | null;
  brand: string;
  /** The attended customer's open draft. */
  draft?: { id: string; itemCount: number } | null;
  /** Where Orders already sits in the nav ('bar', 'side' or null); the customer strip only links it where the nav does not. */
  ordersPlacement?: 'bar' | 'side' | null | 'none';
}) {
  return (
    <header className="glass sticky top-0 z-30 border-b border-line/70 transition-colors duration-300">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-3 px-4 md:px-8 lg:px-12">
        <div className="min-w-0 overflow-hidden">
          <BrandMark theme="default" />
        </div>
        <div className="flex shrink-0 items-center sm:gap-1">
          <ConnectionBadge />
          {/* A driver's screens are pickups and the scanner: no product search. */}
          {profile.permissions.view_catalogue && !(isOpsDriver(profile) && canHandleReturnPickup(profile)) ? <UnifiedSearch categories={categories} customers={searchRights(profile)} /> : null}
          <ShortlistCount />
          <AlertsBell userId={profile.id} alerts={alertScope(profile).length > 0} note="Know at once when something needs you." />
          <WorkspaceButton groups={workspaceGroups(profile)} />
          {/* The portrait opens Settings (/account): Digital ID card and Sign out. Present mode never renders this bar. */}
          <AccountLink avatarUrl={profile.avatarUrl} fullName={profile.full_name} />
        </div>
      </div>
      {priceMode && customer ? (
        <PresentationControls
          customer={customer}
          brand={brand}
          draft={draft}
          ordersPlacement={ordersPlacement}
          canOpenCustomers={canOpen(profile, '/customers')}
          canOpenOrders={canOpen(profile, '/orders')}
          canHandOver={canAccess(profile, 'manage_customers')}
        />
      ) : null}
    </header>
  );
}
