'use client';

import Link from '@/components/app-link';
import { useState } from 'react';
import { SEGMENT_SHORT, type ActiveCustomer } from '@/lib/customer-shared';
import { EndVisitSheet } from '@/components/end-visit-sheet';
import { HandoverSheet } from '@/components/handover-sheet';
import { CartCount } from '@/components/cart-count';

/**
 * The slim strip under the top bar while a customer is attended: "Attending · <Customer>" (opens their profile), their draft
 * (opens it; the add-to-quote orb lands there), Quotations where the nav does not already have it, Hand over and Finish.
 */
export function ActiveCustomerPill({
  customer,
  draft = null,
  ordersPlacement = null,
  canOpenCustomers,
  canOpenOrders,
  canHandOver,
}: {
  customer: ActiveCustomer | null;
  brand?: string;
  /** Their open draft. */
  draft?: { id: string; itemCount: number } | null;
  ordersPlacement?: 'bar' | 'side' | null | 'none';
  /** canOpen() answers: a page the person cannot open is shown as plain text, never as a link. */
  canOpenCustomers: boolean;
  canOpenOrders: boolean;
  canHandOver: boolean;
}) {
  const [endOpen, setEndOpen] = useState(false);

  if (!customer) return null;
  const who = (
    <>
      <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
      <span className="flex min-w-0 flex-col leading-tight md:flex-row md:items-baseline md:gap-1.5">
        <span className="text-xs text-ink-2 md:text-[13px]">
          Attending<span className="max-md:sr-only"> ·</span>
        </span>
        <span className="truncate font-semibold">
          {customer.business_name || customer.full_name}
          <span className="font-normal text-ink-2 max-md:sr-only"> · {SEGMENT_SHORT[customer.segment]}</span>
        </span>
      </span>
    </>
  );
  // 'bar': the dock has Quotations. 'side': only the top-bar Workspace menu (behind a tap, so the strip still links it). null: nowhere. 'none': no quotations flag.
  const showOrders = canOpenOrders && (ordersPlacement === null || ordersPlacement === 'side');

  return (
    <div className="border-b border-line bg-tint">
      <div className="mx-auto flex h-11 w-full max-w-[1440px] items-center justify-between gap-3 px-4 text-[13px] md:px-8 lg:px-12">
        {canOpenCustomers ? (
          <Link href={`/customers/${customer.customerId}`} className="flex h-full min-w-0 flex-1 items-center gap-2 text-ink" title="Open customer profile">
            {who}
          </Link>
        ) : (
          <span className="flex h-full min-w-0 flex-1 items-center gap-2 text-ink">{who}</span>
        )}

        <div className="flex h-full shrink-0 items-center gap-0.5 text-[13px] font-medium">
          {canOpenOrders && draft ? (
            <Link href={`/orders/${draft.id}`} aria-label="Open their draft quotation" className="flex h-full items-center gap-1.5 px-2 text-ink-2 transition-colors hover:text-ink">
              <span className="max-sm:sr-only">Draft</span>
              <CartCount count={draft.itemCount} />
            </Link>
          ) : (
            <CartCount count={0} />
          )}
          {showOrders ? (
            <Link href="/orders" className="flex h-full items-center px-2 text-ink-2 transition-colors hover:text-ink">
              Quotations
            </Link>
          ) : null}
          {canHandOver ? (
            <HandoverSheet customerName={customer.business_name || customer.full_name} className="flex h-full items-center px-2 text-ink-2 transition-colors hover:text-ink" />
          ) : null}
          <button
            type="button"
            onClick={() => setEndOpen(true)}
            className="inline-flex h-full items-center gap-1 px-2 text-ink-2 transition-colors hover:text-ink"
          >
            Finish
          </button>
          <EndVisitSheet open={endOpen} onClose={() => setEndOpen(false)} customerName={customer.business_name || customer.full_name} />
        </div>
      </div>
    </div>
  );
}
