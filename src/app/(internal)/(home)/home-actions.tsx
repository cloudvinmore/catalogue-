'use client';

import { useState } from 'react';
import Link from '@/components/app-link';
import { BookOpen, FilePlus2, UserPlus } from 'lucide-react';
import { SegmentBadge } from '@/components/customer-badges';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { PresentButton } from '@/components/present-dialog';
import { buttonVariants } from '@/components/ui/button';
import type { BrandView } from '@/lib/catalogue-shared';
import type { Segment } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

export type ActiveCustomerCard = { customerId: string; full_name: string; business_name: string | null; segment: Segment; visitCount: number };

/** Compact architectural action controls beneath the Home top panel: stacked on phones, crisp inline row from 640px up. */
const ACTION =
  'press flex h-full min-h-[60px] w-full min-w-0 flex-col items-center justify-center gap-1.5 rounded-card border px-2 py-2.5 text-center text-[12px] leading-tight font-semibold whitespace-normal focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:min-h-12 sm:flex-row sm:gap-2 sm:rounded-full sm:px-5 sm:py-2.5 sm:text-sm sm:whitespace-nowrap [&_svg]:size-4';
const QUIET = 'border-line bg-surface text-ink shadow-contact hover:bg-tint';
/** PresentButton brings its own pill radius; on phones it aligns with the stacked row tiles. */
const PRESENT = cn(ACTION, QUIET, 'max-sm:rounded-card!');

type Props = {
  active: ActiveCustomerCard | null;
  addCustomer: boolean;
  newQuote: boolean;
  /** `showroom`: may turn the screen to a customer. */
  present: boolean;
  canPresentPrices: boolean;
  pool: BrandView;
  canOpenCustomers: boolean;
};

/** Primary Home actions sitting cleanly beneath the unified top panel, or the current customer in their place. */
export function HomeActions({ active, addCustomer, newQuote, present, canPresentPrices, pool, canOpenCustomers }: Props) {
  const [ending, setEnding] = useState(false);

  if (active) {
    const name = active.business_name || active.full_name;
    return (
      <section
        aria-label="Current customer"
        className="flex min-w-0 flex-col justify-between gap-3 rounded-panel border border-primary/30 bg-surface px-4 py-3.5 shadow-contact sm:px-6 xl:flex-row xl:items-center xl:gap-6 xl:px-7"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 text-base font-semibold break-words text-ink">{name}</h2>
            <SegmentBadge segment={active.segment} short />
          </div>
          <p className="mt-0.5 text-xs text-muted tabular-nums">
            {active.business_name ? `${active.full_name} · ` : ''}
            {active.visitCount} {active.visitCount === 1 ? 'visit' : 'visits'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 xl:shrink-0 xl:justify-end">
          <Link href="/catalogue" className={cn(buttonVariants({ size: 'sm' }), 'hit-44')}>
            Catalogue
          </Link>
          {present ? <PresentButton canPresent={canPresentPrices} pool={pool} poolFixed /> : null}
          <Link href={`/catalogue/lookbook?customerId=${active.customerId}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'hit-44')}>
            <BookOpen className="size-4" aria-hidden /> Lookbook PDF
          </Link>
          {canOpenCustomers ? (
            <Link href={`/customers/${active.customerId}`} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'hit-44')}>
              Profile
            </Link>
          ) : null}
          <button
            type="button"
            onClick={() => setEnding(true)}
            className="inline-flex min-h-11 items-center px-2 text-sm font-medium text-muted underline-offset-4 hover:text-danger hover:underline focus-visible:rounded-full focus-visible:outline-2 focus-visible:outline-primary"
          >
            Close visit
          </button>
        </div>
        <EndVisitSheet open={ending} onClose={() => setEnding(false)} customerName={name} />
      </section>
    );
  }

  return (
    <nav aria-label="Start" className="grid min-w-0 auto-cols-fr grid-flow-col gap-2 sm:flex sm:flex-wrap sm:items-center sm:gap-2.5">
      {addCustomer ? (
        <Link href="/customers/new" className={cn(ACTION, 'border-primary bg-primary text-on-primary shadow-contact hover:bg-primary-hover sm:w-auto')}>
          <UserPlus aria-hidden /> Add customer
        </Link>
      ) : null}
      {newQuote ? (
        // Pick the customer first; "Start" there opens the catalogue with their visit.
        <Link href="/customers?find=1&next=/catalogue" className={cn(ACTION, QUIET, 'sm:w-auto')}>
          <FilePlus2 aria-hidden /> New quotation
        </Link>
      ) : null}
      {present ? <PresentButton canPresent={canPresentPrices} pool={pool} poolFixed={false} className={cn(PRESENT, 'sm:w-auto')} /> : null}
    </nav>
  );
}
