'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { SEGMENT_SHORT, type ActiveCustomer } from '@/lib/customer-shared';
import { endCustomerSession } from '@/app/(internal)/customers/actions';

/**
 * Ultra-slim 36px Active Customer Strip harmonized with Limestone / Dark Umber tokens.
 * Shows `<Customer Name> · <Segment>` with 1-tap links to Profile, Orders, and End.
 * Renders nothing when no customer visit is active.
 */
export function ActiveCustomerPill({ customer, draftCount = 0 }: { customer: ActiveCustomer | null; brand?: string; draftCount?: number }) {
  const router = useRouter();
  const [pending, start] = useTransition();

  if (!customer) return null;

  return (
    <div className="border-b border-line bg-tint">
      <div className="mx-auto flex h-9 w-full max-w-6xl items-center justify-between gap-3 px-4 text-xs md:px-8 lg:px-10">
        <Link href={`/customers/${customer.customerId}`} className="flex min-w-0 flex-1 items-center gap-2 text-ink hover:underline">
          <span className="size-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
          <span className="truncate font-semibold">
            {customer.business_name || customer.full_name} · {SEGMENT_SHORT[customer.segment]}
            {draftCount > 0 ? (
              <span className="font-normal text-ink-2 tabular-nums"> · {draftCount} {draftCount === 1 ? 'item' : 'items'}</span>
            ) : null}
          </span>
        </Link>

        <div className="flex shrink-0 items-center gap-3 text-xs font-medium">
          <Link href={`/customers/${customer.customerId}`} className="text-ink-2 transition-colors hover:text-ink">
            Profile
          </Link>
          <Link href="/orders" className="text-ink-2 transition-colors hover:text-ink">
            Orders
          </Link>
          <button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                await endCustomerSession();
                router.refresh();
              })
            }
            className="inline-flex items-center gap-1 text-muted transition-colors hover:text-danger disabled:opacity-50"
          >
            {pending ? <Loader2 className="size-3 animate-spin" /> : null}
            End
          </button>
        </div>
      </div>
    </div>
  );
}
