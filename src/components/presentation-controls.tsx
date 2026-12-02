'use client';

import { usePathname } from 'next/navigation';
import { ActiveCustomerPill } from '@/components/active-customer-pill';
import type { ActiveCustomer } from '@/lib/customer-shared';

/**
 * The slim active-customer strip under the top bar, shown only while a visit is active. Home and the customer pages already show
 * the full customer card with the same actions, so the strip steps aside there instead of repeating them.
 */
export function PresentationControls({
  customer,
  brand,
  draftCount = 0,
  ordersPlacement = null,
  canOpenCustomers,
  canOpenOrders,
  canHandOver,
}: {
  customer: ActiveCustomer | null;
  brand: string;
  draftCount?: number;
  ordersPlacement?: 'bar' | 'side' | null | 'none';
  canOpenCustomers: boolean;
  canOpenOrders: boolean;
  canHandOver: boolean;
}) {
  const pathname = usePathname();
  if (!customer) return null;
  if (pathname === '/' || pathname === '/customers' || pathname === `/customers/${customer.customerId}`) return null;
  return <ActiveCustomerPill customer={customer} brand={brand} draftCount={draftCount} ordersPlacement={ordersPlacement} canOpenCustomers={canOpenCustomers} canOpenOrders={canOpenOrders} canHandOver={canHandOver} />;
}
