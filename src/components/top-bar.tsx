import Link from 'next/link';
import { AccountMenu } from '@/components/account-menu';
import { ActiveCustomerPill } from '@/components/active-customer-pill';
import { GlobalSearch } from '@/components/global-search';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import type { CategoryChip, PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';

/**
 * Sticky header on every internal screen: search always one tap away. Phones also get the wordmark and the
 * account button here; desktop keeps those in the sidebar. Sales/admin see the customer slot (wired in M4)
 * and the customer/dealer price switch.
 */
export function TopBar({
  profile,
  categories,
  priceMode,
  customer,
  brand,
  priceLocked,
}: {
  profile: SessionProfile;
  categories: CategoryChip[];
  priceMode: PriceMode | null;
  customer: ActiveCustomer | null;
  brand: string;
  priceLocked: boolean;
}) {
  const first = profile.full_name.split(/\s+/)[0];
  const customerPill = <ActiveCustomerPill customer={customer} brand={brand} />;

  return (
    <header className="sticky top-0 z-30 border-b border-line bg-paper/90 backdrop-blur">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-4 md:px-8">
        <Link href="/" className="shrink-0 text-[17px] font-bold tracking-tight md:hidden" aria-label="INDFURN home">
          INDFURN
        </Link>
        {profile.permissions.view_catalogue ? <GlobalSearch categories={categories} /> : <span className="flex-1" />}
        {priceMode ? (
          <div className="hidden shrink-0 items-center gap-2 md:flex">
            {customerPill}
            {profile.permissions.view_dp ? <PriceModeToggle mode={priceMode} locked={priceLocked} /> : null}
          </div>
        ) : null}
        <AccountMenu name={first} role={ROLE_LABEL[profile.role]} />
      </div>
      {priceMode ? (
        <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 pb-2.5 md:hidden">
          {customerPill}
          {profile.permissions.view_dp ? <PriceModeToggle mode={priceMode} locked={priceLocked} /> : null}
        </div>
      ) : null}
    </header>
  );
}
