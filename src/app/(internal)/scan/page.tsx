import type { Metadata } from 'next';
import { requirePermission } from '@/lib/auth/session';
import { canAccess, canAnswerStockChecks } from '@/lib/auth/permissions';
import { StockPingAlert } from '@/components/stock-pings';
import { ScanView } from './scan-view';

export const metadata: Metadata = { title: 'Scan' };

/** `?then=claim` (from the claim form): a scanned sticker opens the claim form with that SKU instead of the product page. */
export default async function ScanPage({ searchParams }: { searchParams: Promise<{ then?: string }> }) {
  const [profile, { then }] = await Promise.all([requirePermission('view_catalogue'), searchParams]);
  const forClaim = then === 'claim' && canAccess(profile, 'log_claims');
  return (
    <div className="mx-auto flex max-w-md flex-col gap-5">
      {canAnswerStockChecks(profile) ? <StockPingAlert canDespatch={canAccess(profile, 'manage_despatch')} /> : null}
      <div>
        <h1 className="page-title">{forClaim ? 'Scan the damaged item' : 'Scan a product'}</h1>
        <p className="mt-1.5 text-pretty text-muted">{forClaim ? 'Point the camera at its sticker. The claim form opens with that product.' : 'Point the camera at a product or box sticker.'}</p>
      </div>
      <ScanView then={forClaim ? 'claim' : null} />
    </div>
  );
}
