import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus } from 'lucide-react';
import { ClaimStatusBadge } from '@/components/claim-status-badge';
import { ClaimVideo } from '@/components/claim-video';
import { Alert } from '@/components/ui/card';
import { buttonVariants } from '@/components/ui/button';
import { canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { loadClaimLinkMeta } from '@/lib/claims';
import { signPrivatePaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { CLAIM_BUCKET, CLAIM_TYPE_LABEL, CLAIM_VIDEO_BUCKET, type ClaimStatus, type ClaimType } from '@/lib/validation/claim';

export const metadata: Metadata = { title: 'My Claims' };

type Row = {
  id: string;
  order_id: string | null;
  customer_id: string | null;
  product_id: string | null;
  sku_scanned: string | null;
  quantity: number;
  claim_type: ClaimType;
  status: ClaimStatus;
  photos: string[];
  video_path: string | null;
  notes: string | null;
  resolution_note: string | null;
  created_at: string;
};

const fmt = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' });

export default async function MyClaimsPage({ searchParams }: { searchParams: Promise<{ logged?: string }> }) {
  const profile = await requirePermission('log_claims');
  const sp = await searchParams;
  const supabase = await createClient();

  const canOpenOrders = canAccess(profile, ['create_orders', 'verify_stock']);
  const canOpenCustomers = canAccess(profile, 'manage_customers');

  const { data } = await supabase
    .from('damage_claims')
    .select('id, order_id, customer_id, product_id, sku_scanned, quantity, claim_type, status, photos, video_path, notes, resolution_note, created_at')
    .eq('logged_by', profile.id)
    .order('created_at', { ascending: false })
    .limit(100);
  const rows = (data ?? []) as Row[];

  const [meta, photoUrls, videoUrls] = await Promise.all([
    loadClaimLinkMeta(rows),
    signPrivatePaths(CLAIM_BUCKET, rows.flatMap((r) => r.photos), 60 * 60),
    signPrivatePaths(CLAIM_VIDEO_BUCKET, rows.map((r) => r.video_path).filter((p): p is string => Boolean(p)), 60 * 60),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title">My Claims</h1>
          <p className="mt-1 text-sm text-muted">Return and damage claims you have logged against delivered orders.</p>
        </div>
        <Link href="/claims/new" className={cn(buttonVariants(), 'shrink-0')}>
          <Plus className="size-4" aria-hidden /> Log claim
        </Link>
      </div>

      {sp.logged === '1' ? (
        <Alert tone="ok">Claim submitted and linked to the delivered order.</Alert>
      ) : null}

      {rows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line bg-surface p-8 text-center">
          <p className="font-display text-lg font-semibold text-ink">No claims logged yet</p>
          <p className="mt-1 text-sm text-muted">Claims can be logged for any delivered PI order item.</p>
          <div className="mt-4">
            <Link href="/claims/new" className={buttonVariants({ size: 'sm' })}>
              Log first claim
            </Link>
          </div>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => {
            const docNumber = r.order_id ? meta.orders.get(r.order_id) ?? null : null;
            const customerName = r.customer_id ? meta.customers.get(r.customer_id) ?? null : null;
            const productName = r.product_id ? meta.products.get(r.product_id) ?? null : null;
            const photos = r.photos.map((p) => photoUrls[p]).filter(Boolean);
            const video = r.video_path ? videoUrls[r.video_path] ?? null : null;

            return (
              <li key={r.id} className="rounded-2xl border border-line bg-surface p-4 sm:p-5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-ink">{CLAIM_TYPE_LABEL[r.claim_type].label}</span>
                      <ClaimStatusBadge status={r.status} />
                    </div>
                    <p className="mt-1 text-sm text-ink-2">
                      {productName ?? 'Item'}{' '}
                      {r.sku_scanned ? <span className="text-muted tabular-nums tracking-[0.04em]">({r.sku_scanned})</span> : null}
                      {' · '}
                      <span className="font-medium tabular-nums">Qty {Math.max(1, r.quantity ?? 1)}</span>
                    </p>
                    {docNumber || customerName ? (
                      <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                        {docNumber ? (
                          r.order_id && canOpenOrders ? (
                            <Link href={`/orders/${r.order_id}`} className="font-semibold text-primary underline underline-offset-4 tabular-nums">
                              {docNumber}
                            </Link>
                          ) : (
                            <span className="rounded-full border border-line bg-tint/60 px-2.5 py-0.5 font-semibold text-ink tabular-nums">
                              {docNumber}
                            </span>
                          )
                        ) : null}
                        {customerName ? (
                          r.customer_id && canOpenCustomers ? (
                            <Link href={`/customers/${r.customer_id}`} className="font-medium text-ink underline underline-offset-4">
                              {customerName}
                            </Link>
                          ) : (
                            <span className="font-medium text-ink-2">{customerName}</span>
                          )
                        ) : null}
                      </p>
                    ) : null}
                  </div>
                  <time className="text-xs text-muted tabular-nums">{fmt.format(new Date(r.created_at))}</time>
                </div>

                {photos.length ? (
                  <div className="mt-3 flex gap-2 overflow-x-auto">
                    {photos.map((src, i) => (
                      <a key={src} href={src} target="_blank" rel="noreferrer" className="size-20 shrink-0 overflow-hidden rounded-lg border border-line bg-paper">
                        <img src={src} alt={`Claim photo ${i + 1}`} loading="lazy" className="size-full object-cover" />
                      </a>
                    ))}
                  </div>
                ) : null}

                {video ? <ClaimVideo src={video} className="mt-3" /> : null}
                {r.notes ? <p className="mt-3 text-sm text-ink-2 whitespace-pre-line">{r.notes}</p> : null}
                {r.resolution_note ? (
                  <p className="mt-2 rounded-xl border border-line bg-tint/50 px-3 py-2 text-xs text-ink-2">
                    <span className="font-semibold text-ink">Resolution note:</span> {r.resolution_note}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
