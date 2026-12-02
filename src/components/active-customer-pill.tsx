'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { SEGMENT_SHORT, type ActiveCustomer } from '@/lib/customer-shared';
import { endCustomerSession } from '@/app/(internal)/customers/actions';
import { HandoverSheet } from '@/components/handover-sheet';
import { cn } from '@/lib/utils';

/**
 * Slim active-customer strip: `<Customer> · <Segment>` (opens their profile), Orders where the nav does not already have it, and
 * End visit. Renders nothing when no visit is active.
 */
export function ActiveCustomerPill({
  customer,
  draftCount = 0,
  ordersPlacement = null,
  canOpenCustomers,
  canOpenOrders,
  canHandOver,
}: {
  customer: ActiveCustomer | null;
  brand?: string;
  draftCount?: number;
  ordersPlacement?: 'bar' | 'side' | null | 'none';
  /** canOpen() answers: a page the person cannot open is shown as plain text, never as a link. */
  canOpenCustomers: boolean;
  canOpenOrders: boolean;
  canHandOver: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  if (!customer) return null;
  const who = (
    <>
      <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
      <span className="truncate font-semibold">
        {customer.business_name || customer.full_name} · {SEGMENT_SHORT[customer.segment]}
        {draftCount > 0 ? (
          <span className="font-normal text-ink-2 tabular-nums">
            {' '}
            · {draftCount} {draftCount === 1 ? 'item' : 'items'}
          </span>
        ) : null}
      </span>
    </>
  );
  // 'bar': the bottom bar and sidebar both have Orders. 'side': only the sidebar (1024px+). null: nowhere. 'none': no orders flag.
  const showOrders = canOpenOrders && (ordersPlacement === null || ordersPlacement === 'side');

  return (
    <div className="border-b border-line bg-tint">
      <div className="mx-auto flex h-11 w-full max-w-6xl items-center justify-between gap-3 px-4 text-xs md:px-8 lg:px-10">
        {canOpenCustomers ? (
          <Link href={`/customers/${customer.customerId}`} className="flex h-full min-w-0 flex-1 items-center gap-2 text-ink hover:underline" title="Open customer profile">
            {who}
          </Link>
        ) : (
          <span className="flex h-full min-w-0 flex-1 items-center gap-2 text-ink">{who}</span>
        )}

        <div className="flex h-full shrink-0 items-center gap-1 text-xs font-medium">
          {showOrders ? (
            <Link href="/orders" className={cn('flex h-full items-center px-2 text-ink-2 transition-colors hover:text-ink', ordersPlacement === 'side' && 'lg:hidden')}>
              Orders
            </Link>
          ) : null}
          {canHandOver ? (
            <HandoverSheet customerName={customer.business_name || customer.full_name} className="flex h-full items-center px-2 text-ink-2 transition-colors hover:text-ink" />
          ) : null}
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await endCustomerSession();
                router.refresh();
              })
            }
            className="inline-flex h-full items-center gap-1 px-2 text-muted transition-colors hover:text-danger disabled:opacity-50"
          >
            {pending ? <Loader2 className="size-3 animate-spin" /> : null}
            End visit
          </button>
        </div>
      </div>
    </div>
  );
}
