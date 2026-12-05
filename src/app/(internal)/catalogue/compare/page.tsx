import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { canAccess } from '@/lib/auth/permissions';
import { getCompareProducts, getViewer } from '@/lib/catalogue';
import { CompareView } from './compare-view';

export const metadata: Metadata = { title: 'Compare Products' };
export const dynamic = 'force-dynamic';

export default async function ComparePage({ searchParams }: { searchParams: Promise<{ ids?: string }> }) {
  const [sp, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');

  const urlIds = [...new Set((sp.ids ?? '').split(',').map((s) => s.trim()).filter((s) => /^[0-9a-f-]{36}$/i.test(s)))].slice(0, 3);
  const products = urlIds.length ? await getCompareProducts(viewer, urlIds) : [];
  const showPriceToggle = Boolean(viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));

  return (
    <div className="flex flex-col gap-6 pb-20 lg:pb-10">
      <BrandThemeSync theme="default" override />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <Link href="/catalogue" className="-my-1 mb-2 inline-flex h-10 items-center gap-1.5 rounded-full pr-3 text-xs font-medium text-muted transition-colors hover:text-ink">
            <ArrowLeft className="size-4" aria-hidden /> Catalogue
          </Link>
          <h1 className="page-title">Compare products</h1>
          <p className="mt-1 text-sm text-muted">Side-by-side view of specifications, finishes{viewer.priced ? ', and pricing' : ''}.</p>
        </div>
        {showPriceToggle && viewer.priceMode ? (
          <PriceModeToggle mode={viewer.priceMode} lockReason={viewer.lockReason} segment={viewer.customer?.segment} />
        ) : null}
      </div>

      <CompareView products={products} urlIds={urlIds} priced={viewer.priced} />
    </div>
  );
}
