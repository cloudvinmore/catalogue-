'use client';

import { useState } from 'react';
import Link from '@/components/app-link';
import { BookOpen, Plus } from 'lucide-react';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { SegmentBadge } from '@/components/customer-badges';
import { CallerPanel } from '@/components/phone-order-sheet';
import { buttonVariants } from '@/components/ui/button';
import type { Segment } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

export type ActiveBarCustomer = {
  customerId: string;
  full_name: string;
  business_name: string | null;
  segment: Segment;
  visitCount: number;
};

/**
 * Customer bar on Home (the header strip steps aside here, so these actions appear once).
 * No customer: one search by name, mobile or GSTIN (the caller panel: summary, channel, Start session) and "Add customer".
 * Active customer: summary with Open catalogue, Orders (only where the nav lacks it), Profile and Close session, plus the
 * same search behind "Another customer". The top-bar phone button stays off Home.
 */
export function HomeCustomerBar({
  active,
  catalogueHref,
  ordersPlacement = null,
  canOpenCustomers,
  canOpenOrders,
  canCreateOrders,
}: {
  active: ActiveBarCustomer | null;
  catalogueHref: string;
  ordersPlacement?: 'bar' | 'side' | null | 'none';
  /** canOpen(profile, '/customers'): without it no link into the customer pages is rendered. */
  canOpenCustomers: boolean;
  canOpenOrders: boolean;
  canCreateOrders: boolean;
}) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [endOpen, setEndOpen] = useState(false);
  const rights = { canOpenOrders, canCreateOrders };

  if (active) {
    return (
      <section aria-label="Active customer session" className="rounded-card border border-line bg-surface p-4">
        <div className="flex flex-col justify-between gap-3 md:flex-row md:items-center">
          <div className="min-w-0">
            <p className="micro text-muted">Active customer</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <p className="truncate text-base font-semibold text-ink">{active.business_name || active.full_name}</p>
              <SegmentBadge segment={active.segment} short />
              <span className="text-xs text-muted tabular-nums">
                {active.visitCount} {active.visitCount === 1 ? 'visit' : 'visits'}
              </span>
            </div>
            {active.business_name ? <p className="mt-0.5 truncate text-xs text-muted">{active.full_name}</p> : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link href={catalogueHref} className={buttonVariants()}>
              Open catalogue
            </Link>
            <Link href={`/catalogue/lookbook?customerId=${active.customerId}`} className={buttonVariants({ variant: 'outline' })}>
              <BookOpen className="size-4" aria-hidden /> Lookbook PDF
            </Link>
            {ordersPlacement === null || ordersPlacement === 'side' ? (
              <Link href="/orders" className={buttonVariants({ variant: 'outline' })}>
                Their orders
              </Link>
            ) : null}
            {canOpenCustomers ? (
              <Link href={`/customers/${active.customerId}`} className={buttonVariants({ variant: 'outline' })}>
                Profile
              </Link>
            ) : null}
            <button
              type="button"
              aria-expanded={searchOpen}
              aria-controls="home-caller"
              onClick={() => setSearchOpen((v) => !v)}
              className={cn(buttonVariants({ variant: 'outline' }), searchOpen && 'border-primary')}
            >
              Another customer
            </button>
            <button
              type="button"
              onClick={() => setEndOpen(true)}
              className="inline-flex h-11 items-center px-3 text-sm font-medium text-muted underline-offset-4 transition-colors hover:text-danger hover:underline"
            >
              Close session
            </button>
            <EndVisitSheet open={endOpen} onClose={() => setEndOpen(false)} customerName={active.business_name || active.full_name} />
          </div>
        </div>
        {searchOpen ? (
          <div id="home-caller" className="mt-4 border-t border-line pt-4">
            <CallerPanel rights={rights} onDone={() => setSearchOpen(false)} autoFocus anyChannel />
          </div>
        ) : null}
      </section>
    );
  }

  return (
    <section aria-label="Start with a customer" className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-3 sm:flex-row sm:items-start sm:p-4">
      <div className="min-w-0 flex-1">
        <CallerPanel rights={rights} anyChannel />
      </div>
      {canOpenCustomers ? (
        <Link href="/customers/new" className={cn(buttonVariants(), 'h-12 shrink-0 px-5')}>
          <Plus className="size-4" aria-hidden /> Add customer
        </Link>
      ) : null}
    </section>
  );
}
