import type { Metadata } from 'next';
import Link from 'next/link';
import { Plus, ShieldCheck } from 'lucide-react';
import { EmptyState } from '@/components/ui/empty-state';
import { SuccessNotice } from '@/components/ui/notice';
import { ClaimStatusBadge } from '@/components/claim-status-badge';
import { groupByMonth, LedgerPanel } from '@/components/ledger';
import { ClaimVideo } from '@/components/claim-video';
import { ProductQrPrint } from '@/components/product-qr-print';
import { buttonVariants } from '@/components/ui/button';
import { requirePermission } from '@/lib/auth/session';
import { loadClaimLinkMeta } from '@/lib/claims';
import { labelFor, loadProductLabels } from '@/lib/qr/label-info';
import { canOpen } from '@/lib/nav';
import { signPrivatePaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import { CLAIM_BUCKET, CLAIM_TYPE_LABEL, CLAIM_VIDEO_BUCKET, claimRef, type ClaimStatus, type ClaimType } from '@/lib/validation/claim';

export const metadata: Metadata = { title: 'My claims' };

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

  const canOpenOrders = canOpen(profile, '/orders');
  const canOpenCustomers = canOpen(profile, '/customers');

  const { data } = await supabase
    .from('damage_claims')
    .select('id, order_id, customer_id, product_id, sku_scanned, quantity, claim_type, status, photos, video_path, notes, resolution_note, created_at')
    .eq('logged_by', profile.id)
    .order('created_at', { ascending: false })
    .limit(100);
  const rows = (data ?? []) as Row[];
  // ?logged=<claim id> after submitting (own claims only: the list above is filtered to logged_by = me). `1` from older links.
  const justLogged = sp.logged && sp.logged !== '1' ? rows.find((r) => r.id === sp.logged) ?? null : null;

  // Price-free sticker facts (brand, name, colour) for the optional "Print QR" on each claim; warehouse reads the same views.
  const [meta, photoUrls, videoUrls, labelInfo] = await Promise.all([
    loadClaimLinkMeta(rows),
    signPrivatePaths(CLAIM_BUCKET, rows.flatMap((r) => r.photos), 60 * 60),
    signPrivatePaths(CLAIM_VIDEO_BUCKET, rows.map((r) => r.video_path).filter((p): p is string => Boolean(p)), 60 * 60),
    loadProductLabels(rows.map((r) => r.sku_scanned)),
  ]);

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 pb-24 lg:pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="page-title">My claims</h1>
          <p className="mt-1.5 text-sm text-pretty text-muted">Return and damage claims you have logged against delivered orders.</p>
        </div>
        {/* The empty state carries "Log first claim", so the header leaves its button out then. */}
        {rows.length ? (
          <Link href="/claims/new" className={cn(buttonVariants(), 'shrink-0')}>
            <Plus className="size-4" aria-hidden /> Log claim
          </Link>
        ) : null}
      </div>

      {sp.logged ? (
        <SuccessNotice
          title="Claim submitted"
          actions={
            <>
              {justLogged?.order_id && canOpenOrders ? (
                <Link href={`/orders/${justLogged.order_id}`} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                  View on order
                </Link>
              ) : null}
              <Link href="/claims/new" className={buttonVariants({ size: 'sm' })}>
                Log another claim
              </Link>
            </>
          }
        >
          {justLogged ? (
            <>
              Reference <span className="font-semibold tabular-nums text-ink">{claimRef(justLogged.id)}</span>
              {justLogged.order_id && meta.orders.get(justLogged.order_id) ? <>, linked to {meta.orders.get(justLogged.order_id)}</> : null}. The office reviews it next.
            </>
          ) : (
            'Linked to the delivered order. The office reviews it next.'
          )}
        </SuccessNotice>
      ) : null}

      {rows.length === 0 ? (
        <EmptyState
          icon={<ShieldCheck />}
          title="No claims logged yet"
          actions={
            <Link href="/claims/new" className={buttonVariants()}>
              <Plus aria-hidden /> Log first claim
            </Link>
          }
        >
          When a delivered item comes back damaged or wrong, log it here with photos. Only delivered PI orders can be claimed.
        </EmptyState>
      ) : (
        <LedgerPanel
          label="My claims"
          groups={groupByMonth(rows, (r) => r.created_at)}
          rowKey={(r) => r.id}
          renderRow={(r) => {
            const docNumber = r.order_id ? meta.orders.get(r.order_id) ?? null : null;
            const customerName = r.customer_id ? meta.customers.get(r.customer_id) ?? null : null;
            const productName = r.product_id ? meta.products.get(r.product_id) ?? null : null;
            const photos = r.photos.map((p) => photoUrls[p]).filter(Boolean);
            const video = r.video_path ? videoUrls[r.video_path] ?? null : null;

            return (
              <div className="px-4 py-4 sm:px-5">
                <div className="flex items-baseline justify-between gap-3">
                  {docNumber && r.order_id && canOpenOrders ? (
                    <Link href={`/orders/${r.order_id}`} className="text-[15px] font-bold tracking-[0.01em] text-ink tabular-nums underline-offset-4 hover:text-primary hover:underline">
                      {docNumber}
                    </Link>
                  ) : (
                    <p className="text-[15px] font-bold tracking-[0.01em] text-ink tabular-nums">{docNumber ?? claimRef(r.id)}</p>
                  )}
                  <time dateTime={r.created_at} className="shrink-0 text-xs text-muted tabular-nums">
                    {fmt.format(new Date(r.created_at))}
                  </time>
                </div>
                <p className="mt-1 text-sm text-ink-2">
                  <span className="font-semibold text-ink">{CLAIM_TYPE_LABEL[r.claim_type].label}</span>
                  {' · '}
                  {productName ?? 'Item'} {r.sku_scanned ? <span className="text-muted tabular-nums tracking-[0.04em]">({r.sku_scanned})</span> : null}
                  {' · '}
                  <span className="font-medium tabular-nums">Qty {Math.max(1, r.quantity ?? 1)}</span>
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <ClaimStatusBadge status={r.status} />
                  {customerName ? (
                    r.customer_id && canOpenCustomers ? (
                      <Link href={`/customers/${r.customer_id}`} className="text-xs font-medium text-ink underline underline-offset-4">
                        {customerName}
                      </Link>
                    ) : (
                      <span className="text-xs font-medium text-ink-2">{customerName}</span>
                    )
                  ) : null}
                  {r.sku_scanned ? (
                    <span className="ml-auto">
                      <ProductQrPrint
                        items={[{ key: r.id, label: labelFor(r.sku_scanned, labelInfo, { name: productName }) }]}
                        fileStem={r.sku_scanned}
                        trigger="Print QR"
                        compact
                      />
                    </span>
                  ) : null}
                </div>
                {photos.length ? (
                  <div className="mt-3 flex gap-2 overflow-x-auto">
                    {photos.map((src, i) => (
                      <a key={src} href={src} target="_blank" rel="noreferrer" className="size-20 shrink-0 overflow-hidden rounded-card border border-line bg-paper">
                        <img src={src} alt={`Claim photo ${i + 1}`} loading="lazy" className="size-full object-cover" />
                      </a>
                    ))}
                  </div>
                ) : null}

                {video ? <ClaimVideo src={video} className="mt-3" /> : null}
                {r.notes ? <p className="mt-3 text-sm text-ink-2 whitespace-pre-line">{r.notes}</p> : null}
                {r.resolution_note ? (
                  <p className="mt-2 rounded-panel bg-tint px-3 py-2 text-xs text-ink-2">
                    <span className="font-semibold text-ink">Resolution note:</span> {r.resolution_note}
                  </p>
                ) : null}
              </div>
            );
          }}
        />
      )}
    </div>
  );
}
