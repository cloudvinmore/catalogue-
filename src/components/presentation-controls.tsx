'use client';

import { ActiveCustomerPill } from '@/components/active-customer-pill';
import type { ActiveCustomer } from '@/lib/customer-shared';

/** Renders the slim Active Customer Strip directly under the top bar ONLY when a customer visit is active. */
export function PresentationControls({
  customer,
  brand,
  draftCount = 0,
}: {
  customer: ActiveCustomer | null;
  brand: string;
  draftCount?: number;
}) {
  if (!customer) return null;
  return <ActiveCustomerPill customer={customer} brand={brand} draftCount={draftCount} />;
}
