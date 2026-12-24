'use client';

import { useState } from 'react';
import Link from '@/components/app-link';
import { ChevronRight, FilePlus2, UserPlus, UserRoundCheck } from 'lucide-react';
import { SegmentBadge } from '@/components/customer-badges';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { NewQuotationButton } from '@/components/new-quotation-button';
import { PresentButton } from '@/components/present-dialog';
import { QuickAttendDialog } from '@/components/quick-attend';
import { Button, buttonVariants } from '@/components/ui/button';
import type { BrandView } from '@/lib/catalogue-shared';
import type { Segment } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';

export type ActiveCustomerCard = {
  customerId: string;
  full_name: string;
  business_name: string | null;
  segment: Segment;
  visitCount: number;
  /** Their open draft quotation. */
  draft: { id: string; itemCount: number } | null;
};

/** One row at every size: Attend customer leads (the only filled one), the other two stay quiet. */
const ACTION =
  'press flex min-h-16 min-w-0 flex-col items-center justify-center gap-1.5 rounded-card border px-1 py-2 text-center text-[13px] leading-tight font-semibold shadow-contact transition-colors sm:min-h-14 sm:flex-row sm:gap-2.5 sm:px-4 sm:text-[15px] [&_svg]:size-5';
const LEAD = 'border-primary bg-primary text-on-primary hover:bg-primary-hover';
const QUIET = 'border-line bg-surface text-ink hover:bg-tint';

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

/** The Home actions beneath the top panel, or the customer being attended in their place. */
export function HomeActions({ active, addCustomer, newQuote, present, canPresentPrices, pool, canOpenCustomers }: Props) {
  const [ending, setEnding] = useState(false);
  const [attending, setAttending] = useState(false);

  if (active) {
    const name = active.business_name || active.full_name;
    return (
      <section
        aria-label={`Attending ${name}`}
        className="flex min-w-0 flex-col justify-between gap-4 rounded-panel border border-primary/30 bg-surface p-4 shadow-contact sm:px-6 xl:flex-row xl:items-center xl:gap-6 xl:px-7"
      >
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-[13px] font-medium text-ink-2">
            <span className="size-2 rounded-full bg-ok" aria-hidden /> Attending
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
            <h2 className="min-w-0 text-lg leading-snug font-semibold break-words text-ink">
              {canOpenCustomers ? (
                <Link href={`/customers/${active.customerId}`} className="hit-44 inline-flex items-center gap-0.5 hover:underline hover:underline-offset-4">
                  {name} <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              ) : (
                name
              )}
            </h2>
            <SegmentBadge segment={active.segment} short />
          </div>
          <p className="mt-0.5 text-sm text-muted tabular-nums">
            {active.business_name ? `${active.full_name} · ` : ''}
            {active.visitCount} {active.visitCount === 1 ? 'visit' : 'visits'}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center xl:shrink-0 xl:justify-end [&>*]:max-sm:px-2.5">
          <Link href="/catalogue" className={cn(buttonVariants(), !active.draft && 'max-sm:col-span-2')}>
            Open catalogue
          </Link>
          {active.draft ? (
            <Link href={`/orders/${active.draft.id}`} className={buttonVariants({ variant: 'outline' })}>
              Continue draft <span className="tabular-nums">({active.draft.itemCount})</span>
            </Link>
          ) : null}
          <Button type="button" variant="outline" className="max-sm:col-span-2" onClick={() => setEnding(true)} aria-haspopup="dialog">
            Finish & follow-up
          </Button>
          {present ? <PresentButton canPresent={canPresentPrices} pool={pool} poolFixed className="h-11 text-sm" /> : null}
          <Link href={`/catalogue/lookbook?customerId=${active.customerId}`} className={cn(buttonVariants({ variant: 'outline' }), !present && 'max-sm:col-span-2')}>
            Lookbook PDF
          </Link>
        </div>
        <EndVisitSheet open={ending} onClose={() => setEnding(false)} customerName={name} />
      </section>
    );
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <nav aria-label="Quick actions" className="grid min-w-0 auto-cols-auto grid-flow-col gap-2 sm:auto-cols-fr sm:gap-3">
        {addCustomer ? (
          <button type="button" aria-haspopup="dialog" onClick={() => setAttending(true)} className={cn(ACTION, LEAD)}>
            <UserRoundCheck aria-hidden /> Attend customer
          </button>
        ) : null}
        {newQuote ? (
          <NewQuotationButton attending={null} className={cn(ACTION, QUIET)}>
            <FilePlus2 aria-hidden /> New quotation
          </NewQuotationButton>
        ) : null}
        {addCustomer ? (
          <Link href="/customers/new" className={cn(ACTION, QUIET)}>
            <UserPlus aria-hidden /> New customer
          </Link>
        ) : null}
        {addCustomer ? <QuickAttendDialog open={attending} onClose={() => setAttending(false)} purpose="attend" canQuote={newQuote} /> : null}
      </nav>
      {addCustomer ? <p className="px-1 text-[13px] text-muted">Attend: choose a customer, then show them the catalogue.</p> : null}
    </div>
  );
}
