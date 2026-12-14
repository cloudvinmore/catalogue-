import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { PageBackLink } from '@/components/page-back-link';
import { BrandBadge } from '@/components/ui/badge';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { requirePermission } from '@/lib/auth/session';
import { changeRows } from '@/lib/product-changes';
import { getUpdateRequest } from '@/lib/product-approvals';
import { relativeTime } from '@/lib/relative-time';
import { DecisionPanel } from '../../decision-panel';

export const metadata: Metadata = { title: 'Change request' };
export const dynamic = 'force-dynamic';

/** A price or detail change asked for on a live product: before and after, then approve or reject. manage_products only. */
export default async function UpdateRequestPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission('manage_products');
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const request = await getUpdateRequest(id);
  if (!request) notFound();
  const { product, proposed } = request;
  const rows = changeRows({ ...product, variants: product.product_variants }, proposed);

  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 pb-24 lg:pb-10">
      <div className="flex flex-col items-start gap-2">
        <PageBackLink href="/pending" label="Pending" className="mb-0" />
        <h1 className="page-title text-balance">{product.name}</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <span translate="no">{product.sku_code}</span>
          <BrandBadge brand={product.brand} subBrand={product.sub_brand} />
          <span>
            {request.submitter} · {relativeTime(request.at)}
          </span>
          <Link href={`/admin/products/${product.id}`} className="hit-44 font-semibold text-primary underline underline-offset-4">
            Open the product
          </Link>
        </p>
      </div>

      {request.note ? (
        <Alert>
          <span className="font-semibold">Note:</span> {request.note}
        </Alert>
      ) : null}

      {request.status !== 'PENDING' ? (
        <Alert>
          {request.status === 'APPROVED' ? 'Approved. The live product has these changes.' : `Rejected.${request.reviewNote ? ` ${request.reviewNote}` : ''}`}
        </Alert>
      ) : (
        <>
          <Card>
            <CardHeader>
              <CardTitle>What changes</CardTitle>
            </CardHeader>
            <CardContent>
              {rows.length ? (
                <dl className="divide-y divide-line">
                  {rows.map((r) => (
                    <div key={r.key} className="py-3 first:pt-0 last:pb-0">
                      <dt className="text-xs font-semibold text-muted">{r.label}</dt>
                      <dd className="mt-1 grid gap-2 text-sm sm:grid-cols-2">
                        <span className="min-w-0 rounded-field bg-tint px-3 py-2 break-words whitespace-pre-line text-muted">
                          <span className="block text-xs font-semibold">Before</span>
                          {r.before}
                        </span>
                        <span className="min-w-0 rounded-field border border-primary/40 bg-gold-soft/60 px-3 py-2 font-semibold break-words whitespace-pre-line text-ink">
                          <span className="block text-xs font-semibold text-primary">After</span>
                          {r.after}
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              ) : (
                <p className="text-sm text-muted">The product already has these values.</p>
              )}
            </CardContent>
          </Card>
          <DecisionPanel
            kind="update"
            id={request.id}
            mrp={proposed.mrp_price ?? Number(product.mrp_price)}
            dp={proposed.dp_price ?? Number(product.dp_price)}
            gst={proposed.gst_rate ?? Number(product.gst_rate)}
          />
        </>
      )}
    </div>
  );
}
