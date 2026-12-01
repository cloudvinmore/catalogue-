import Link from 'next/link';
import { AccountMenu } from '@/components/account-menu';
import { GlobalSearch } from '@/components/global-search';
import { PresentationControls } from '@/components/presentation-controls';
import type { CategoryChip, PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';
import { ROLE_LABEL, type SessionProfile } from '@/lib/types';

/**
 * Frosted sticky header on every internal screen: search (with a one-tap scan button inside it) always one tap away.
 * Phones and tablets also get the wordmark and the account button here; desktop keeps those in the sidebar. People who see
 * prices also get the customer pill (not on Home) and, on the catalogue and product screens, the D2C / B2B switch (needs view_dp).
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
  const controls = priceMode
    ? { customer, brand, priceMode, priceLocked, canSwitchPrice: !!profile.permissions.view_dp }
    : null;

  return (
    <header className="sticky top-0 z-30 border-b border-line/80 bg-surface/80 backdrop-blur-md backdrop-saturate-150">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-3 px-4 md:gap-4 md:px-8 lg:px-10">
        <Link href="/" className="wordmark shrink-0 text-[17px] leading-none tracking-[0.2em] md:text-[19px] md:tracking-[0.28em] lg:hidden" aria-label="INDFURN home">
          INDFURN
        </Link>
        {profile.permissions.view_catalogue ? <GlobalSearch categories={categories} /> : <span className="flex-1" />}
        {controls ? <PresentationControls variant="inline" {...controls} /> : null}
        <AccountMenu fullName={profile.full_name} role={ROLE_LABEL[profile.role]} department={profile.department} />
      </div>
      {controls ? <PresentationControls variant="row" {...controls} /> : null}
    </header>
  );
}
