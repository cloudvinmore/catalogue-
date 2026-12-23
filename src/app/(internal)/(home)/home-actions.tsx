'use client';

import { useState } from 'react';
import Link from '@/components/app-link';
import { DoorOpen, FilePlus2, UserPlus } from 'lucide-react';
import { SegmentBadge } from '@/components/customer-badges';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { PresentButton } from '@/components/present-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import type { BrandView } from '@/lib/catalogue-shared';
import type { Segment } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

export type ActiveCustomerCard = { customerId: string; full_name: string; business_name: string | null; segment: Segment; visitCount: number };

/** Three equal actions in one row at every size: icon over the word on a phone, beside it from 640px. */
const ACTION =
  'press flex min-h-[72px] min-w-0 flex-col items-center justify-center gap-2 rounded-card border border-line bg-surface px-1.5 py-3 text-center text-[13px] leading-tight font-semibold text-ink shadow-contact transition-colors hover:bg-tint sm:min-h-14 sm:flex-row sm:gap-2.5 sm:px-4 sm:text-[15px] [&_svg]:size-5';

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
        className="flex min-w-0 flex-col justify-between gap-4 rounded-panel border border-primary/30 bg-surface p-4 shadow-contact sm:px-6 xl:flex-row xl:items-center xl:gap-6 xl:px-7"
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="min-w-0 text-lg leading-snug font-semibold break-words text-ink">{name}</h2>
            <SegmentBadge segment={active.segment} short />
          </div>
          <p className="mt-0.5 text-sm text-muted tabular-nums">
            {active.business_name ? `${active.full_name} · ` : ''}
            {active.visitCount} {active.visitCount === 1 ? 'visit' : 'visits'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center xl:shrink-0 xl:justify-end">
          <Link href="/catalogue" className={buttonVariants()}>
            Open catalogue
          </Link>
          <Button type="button" variant="outline" onClick={() => setEnding(true)} aria-haspopup="dialog">
            Close visit
          </Button>
          {present ? <PresentButton canPresent={canPresentPrices} pool={pool} poolFixed className="h-11 text-sm" /> : null}
          <Link href={`/catalogue/lookbook?customerId=${active.customerId}`} className={buttonVariants({ variant: 'outline' })}>
            Lookbook PDF
          </Link>
          {canOpenCustomers ? (
            <Link href={`/customers/${active.customerId}`} className={cn(buttonVariants({ variant: 'ghost' }), 'max-sm:col-span-2 sm:px-2')}>
              View customer
            </Link>
          ) : null}
        </div>
        <EndVisitSheet open={ending} onClose={() => setEnding(false)} customerName={name} />
      </section>
    );
  }

  return (
    <nav aria-label="Quick actions" className="grid min-w-0 auto-cols-fr grid-flow-col gap-2 sm:gap-3">
      {addCustomer ? (
        <Link href="/customers/new" className={ACTION}>
          <UserPlus aria-hidden /> New customer
        </Link>
      ) : null}
      {newQuote ? (
        // The customer first: every card there has New quotation (or their open draft) and Start visit.
        <Link href="/customers?find=1&next=/catalogue" className={ACTION}>
          <FilePlus2 aria-hidden /> New quotation
        </Link>
      ) : null}
      {addCustomer ? (
        <Link href="/customers?find=1" className={ACTION}>
          <DoorOpen aria-hidden /> Start visit
        </Link>
      ) : null}
    </nav>
  );
}
