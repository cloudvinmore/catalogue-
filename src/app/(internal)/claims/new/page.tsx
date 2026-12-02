import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { UUID_RE } from '@/lib/api-utils';
import { canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { searchClaimableOrders } from '@/lib/claims';
import { getActiveCustomer } from '@/lib/customer-session';
import { claimSearchSchema } from '@/lib/validation/claim';
import { ClaimForm } from './claim-form';

export const metadata: Metadata = { title: 'Log a return or damage claim' };

type Search = { orderId?: string; sku?: string };

export default async function NewClaimPage({ searchParams }: { searchParams: Promise<Search> }) {
  const profile = await requirePermission('log_claims');
  const sp = await searchParams;

  const orderId = sp.orderId && UUID_RE.test(sp.orderId) ? sp.orderId : undefined;
  const sku = (sp.sku ?? '').trim().toUpperCase().slice(0, 50) || undefined;
  // The active customer narrows the list only for people who may handle customers, and only when nothing more specific was asked.
  const active = !orderId && !sku && canAccess(profile, 'manage_customers') ? await getActiveCustomer() : null;

  const search = claimSearchSchema.parse(orderId ? { orderId } : sku ? { sku } : active ? { customerId: active.customerId } : {});
  const { orders, nextCursor } = await searchClaimableOrders(search);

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
        // Warehouse and production see only the last 14 days until they search.
        recentIsLimited={profile.role !== 'super_admin' && !canAccess(profile, ['manage_customers', 'create_orders', 'verify_stock'])}
        activeCustomer={active ? { id: active.customerId, name: active.business_name || active.full_name } : null}
        initialSku={sku ?? null}
        initialOrderId={orderId ?? null}
        initialOrders={orders}
        initialCursor={nextCursor}
      />
    </div>
  );
}
