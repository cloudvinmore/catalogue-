import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft, ShieldCheck } from 'lucide-react';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { canAccess, canWorkOrders, isDigitalMarketing } from '@/lib/auth/permissions';
import { getViewer, lockedBrands } from '@/lib/catalogue';
import { loadCustomerLookbookContext, loadLookbookProducts, loadRecentPublicProducts } from '@/lib/lookbook';
import { LOOKBOOK_MAX_PRODUCTS, type LookbookCustomerPrefill, type LookbookProduct } from '@/lib/lookbook-shared';
import { LookbookBuilder } from './lookbook-builder';

export const metadata: Metadata = { title: 'Lookbook PDF' };
export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function LookbookPage({ searchParams }: { searchParams: Promise<{ ids?: string; customerId?: string }> }) {
  const [sp, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue') || isDigitalMarketing(viewer.profile)) redirect('/?denied=1');

  const canManageCustomers = canAccess(viewer.profile, 'manage_customers');
  const canOrders = canWorkOrders(viewer.profile);
  const urlIds = [...new Set((sp.ids ?? '').split(',').map((s) => s.trim()).filter((s) => UUID_RE.test(s)))].slice(0, LOOKBOOK_MAX_PRODUCTS);
  const targetCustomerId =
    sp.customerId && UUID_RE.test(sp.customerId.trim())
      ? sp.customerId.trim()
      : viewer.customer?.customerId ?? null;

  const brands = lockedBrands(viewer); // an open visit's catalogue: the lookbook holds nothing of another brand
  const [explicitProducts, customerCtx, recentProducts] = await Promise.all([
    urlIds.length ? loadLookbookProducts(urlIds, brands) : Promise.resolve([] as LookbookProduct[]),
    targetCustomerId ? loadCustomerLookbookContext(targetCustomerId, { canManageCustomers, canWorkOrders: canOrders }) : Promise.resolve(null),
    loadRecentPublicProducts(8, brands),
  ]);

  // If explicit ?ids= came in (e.g. from the shortlist), keep those IDs; otherwise prefill from customer's visits / drafts.
  const initialProducts = urlIds.length > 0 ? explicitProducts : (customerCtx?.products ?? []).filter((p) => !brands || brands.includes(p.brand));
  const customerPrefill: LookbookCustomerPrefill | null =
    customerCtx?.customer ??
    (viewer.customer
      ? {
          id: viewer.customer.customerId,
          displayName: viewer.customer.business_name || viewer.customer.full_name,
          whatsapp: null,
        }
      : null);

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-24 lg:pb-10">
      <BrandThemeSync theme="default" override />

      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link
            href={customerPrefill && sp.customerId ? `/customers/${customerPrefill.id}` : '/catalogue'}
            className="-my-1 mb-2 inline-flex h-10 items-center gap-1.5 rounded-full pr-3 text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            <ArrowLeft className="size-4" aria-hidden />
            {customerPrefill && sp.customerId ? `Back to ${customerPrefill.displayName}` : 'Catalogue'}
          </Link>
          <h1 className="page-title">Lookbook PDF</h1>
          <p className="mt-1.5 max-w-2xl text-sm text-muted">
            Up to {LOOKBOOK_MAX_PRODUCTS} pieces with photos, colours and specifications, in one PDF for WhatsApp.
          </p>
        </div>

        <div className="inline-flex items-center gap-1.5 rounded-full border border-ok/30 bg-ok/[0.08] px-3 py-1.5 text-xs font-semibold text-ok">
          <ShieldCheck className="size-3.5 shrink-0" aria-hidden />
          <span>No prices in this PDF</span>
        </div>
      </div>

      <LookbookBuilder
        initialProducts={initialProducts}
        hasUrlIds={urlIds.length > 0}
        hasCustomerParam={Boolean(sp.customerId)}
        customerPrefill={customerPrefill}
        suggestions={recentProducts}
        saveTo={canManageCustomers && viewer.customer ? viewer.customer.business_name || viewer.customer.full_name : null}
      />
    </div>
  );
}
