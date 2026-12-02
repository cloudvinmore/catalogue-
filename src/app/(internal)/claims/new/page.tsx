import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { UUID_RE } from '@/lib/api-utils';
import { canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { listClaimableOrders } from '@/lib/claims';
import { getActiveCustomer } from '@/lib/customer-session';
import type { ClaimableOrder } from '@/lib/validation/claim';
import { ClaimForm } from './claim-form';

export const metadata: Metadata = { title: 'Log a return or damage claim' };

type Search = { orderId?: string; customerId?: string; sku?: string };

export default async function NewClaimPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('log_claims');
  const sp = await searchParams;

  const canPickCustomer = canAccess(profile, 'manage_customers');
  const paramOrderId = sp.orderId && UUID_RE.test(sp.orderId) ? sp.orderId : null;
  const paramCustomerId = sp.customerId && UUID_RE.test(sp.customerId) ? sp.customerId : null;
  const paramSku = (sp.sku ?? '').trim().toUpperCase().slice(0, 50) || null;

  const activeSessionCustomer = canPickCustomer ? await getActiveCustomer() : null;
  const initialCustomer = paramCustomerId
    ? null
    : activeSessionCustomer
      ? {
          id: activeSessionCustomer.customerId,
          name: activeSessionCustomer.full_name,
          business: activeSessionCustomer.business_name,
          mobile: '',
        }
      : null;

  // When arriving from an Order detail link (`?orderId=`), fetch delivered orders unfiltered so the chosen order is guaranteed present.
  // When arriving via QR/product (`?sku=`), fetch delivered orders matching that SKU; otherwise pre-filter by customer if known.
  const effectiveCustomerFilter = paramOrderId ? null : paramSku ? null : (paramCustomerId ?? initialCustomer?.id ?? null);
  let initialOrders: ClaimableOrder[] = [];
  let initialOrder: ClaimableOrder | null = null;

  if (paramOrderId) {
    const allDelivered = await listClaimableOrders();
    initialOrder = allDelivered.find((o) => o.order_id === paramOrderId) ?? null;
    initialOrders = initialOrder ? [initialOrder] : allDelivered;
  } else {
    initialOrders = await listClaimableOrders({
      customerId: effectiveCustomerFilter,
      sku: paramSku,
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex items-center justify-between gap-3">
        <Link href="/claims" className="-my-2 inline-flex min-h-11 items-center gap-1.5 rounded-full pr-3 text-sm font-medium text-muted transition-colors hover:text-ink">
          <ArrowLeft className="size-4" /> My claims
        </Link>
        <span className="rounded-full border border-line bg-tint/60 px-3 py-1 text-xs font-medium text-ink-2">
          Delivered PI orders only
        </span>
      </div>

      <div>
        <h1 className="page-title">Log a return or damage claim</h1>
        <p className="mt-1.5 text-sm text-muted">
          Each claim is tied to a delivered item and its customer, so the warehouse, sales and the office see the same record.
        </p>
      </div>

      <ClaimForm
        userId={profile.id}
        canPickCustomer={canPickCustomer}
        initialMode={paramOrderId ? 'all' : paramSku ? 'all' : effectiveCustomerFilter && canPickCustomer ? 'customer' : canPickCustomer ? 'customer' : 'all'}
        initialCustomer={
          initialOrder
            ? { id: initialOrder.customer_id, name: initialOrder.customer_name, business: initialOrder.business_name, mobile: '' }
            : initialCustomer
        }
        initialOrderId={initialOrder?.order_id ?? paramOrderId}
        initialSku={paramSku}
        initialOrders={initialOrders}
      />
    </div>
  );
}
