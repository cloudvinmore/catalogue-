'use client';

import { usePathname } from 'next/navigation';
import { ActiveCustomerPill } from '@/components/active-customer-pill';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import type { PriceMode } from '@/lib/catalogue-shared';
import type { ActiveCustomer } from '@/lib/customer-shared';

/** Screens where a salesperson presents products: the D2C / B2B price switch lives here and nowhere else. */
const PRESENTING = /^\/(catalogue|products\/|p\/)/;

/**
 * Customer pill + D2C / B2B switch in the top bar, shown only where they are useful:
 *  - Home keeps a clean header: no "Start a customer visit" prompt (it is a Quick action) and no price switch.
 *  - The price switch needs view_dp and appears on the catalogue and product screens only.
 * `inline` is the desktop slot beside the search (from lg, once the sidebar leaves room); `row` is the strip under the search on phones and tablets.
 */
export function PresentationControls({
  variant,
  customer,
  brand,
  priceMode,
  priceLocked,
  canSwitchPrice,
}: {
  variant: 'inline' | 'row';
  customer: ActiveCustomer | null;
  brand: string;
  priceMode: PriceMode;
  priceLocked: boolean;
  canSwitchPrice: boolean;
}) {
  const pathname = usePathname();
  const showPill = !!customer || pathname !== '/';
  const showToggle = canSwitchPrice && PRESENTING.test(pathname);
  if (!showPill && !showToggle) return null;

  const pill = showPill ? <ActiveCustomerPill customer={customer} brand={brand} /> : <span />;
  const toggle = showToggle ? <PriceModeToggle mode={priceMode} locked={priceLocked} /> : null;

  if (variant === 'inline') {
    return (
      <div className="hidden shrink-0 items-center gap-2 lg:flex">
        {showPill ? pill : null}
        {toggle}
      </div>
    );
  }
  return (
    <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-2 px-4 pb-2.5 md:px-8 lg:hidden">
      {pill}
      {toggle}
    </div>
  );
}
