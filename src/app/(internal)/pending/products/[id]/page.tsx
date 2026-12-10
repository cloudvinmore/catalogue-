import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { CheckCheck, ChevronLeft, EyeOff, ImageOff } from 'lucide-react';
import { z } from 'zod';
import { StatusDot } from '@/components/ledger';
import { BrandBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Alert, Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { getProductForMedia, listCategories, signImagePaths, type MediaProduct } from '@/lib/products';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';
import { specRows } from '@/lib/specs';
import { createClient } from '@/lib/supabase/server';
import { specsFromJson } from '@/lib/validation/product';
import { MediaForm } from '../../../admin/products/media-form';
import { DeleteDraft, PricingReview } from './pricing-review';

export const metadata: Metadata = { title: 'Pending product' };
export const dynamic = 'force-dynamic';

/**
 * One product on its way to the catalogue. A product waiting for photos gets the price-free editor (only the owner and managers
 * who price are sent to the full form). A draft waiting for a price is reviewed here by whoever prices (manage_products).
 * Everything comes from the price-free function; the one price figure read from the table (the stored GST rate) is read only
 * for manage_products. Once published, the page says so: publishing re-renders it, and it must not move on by itself.
 */
export default async function PendingProductPage({ params }: { params: Promise<{ id: string }> }) {
  const profile = await requirePermission(MEDIA_ACCESS);
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();
  const product = await getProductForMedia(id);
  if (!product) notFound();
  if (product.publish_status === 'PUBLISHED') {
    return <Published id={id} name={product.name} live={product.is_active} canBrowse={canAccess(profile, 'view_catalogue')} />;
  }

  // A product waiting for photos already has its price: the owner and managers get the full editor. Anyone else doing photos
  // gets the price-free editor, catalogue editors included.
  const leader = profile.role === 'super_admin' || profile.role === 'manager';
  if (canAccess(profile, 'manage_products') && leader && product.publish_status === 'PENDING_MEDIA') redirect(`/admin/products/${id}`);
  const prices = canAccess(profile, 'manage_products') && product.publish_status !== 'PENDING_MEDIA';

  const signedUrls = await signImagePaths(product.variants.flatMap((v) => v.images));
  const status = product.publish_status;

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div className="flex flex-col items-start gap-2">
        <Link href="/pending" className="hit-44 inline-flex items-center gap-1 text-sm font-medium text-ink-2 hover:text-ink">
          <ChevronLeft className="size-4" aria-hidden /> Pending
        </Link>
        <h1 className="page-title text-balance">{product.name}</h1>
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
          <span translate="no">{product.sku_code}</span>
          <BrandBadge brand={product.brand} subBrand={product.sub_brand} />
          <StatusDot dot={PUBLISH_DOT[status]}>{PUBLISH_LABEL[status]}</StatusDot>
        </p>
      </div>

      {status === 'CHANGES_REQUESTED' && product.review_note ? (
        <Alert tone="error">
          <span className="font-semibold">Sent back:</span> {product.review_note}
        </Alert>
      ) : null}

      {prices ? (
        <>
          <ProductFacts product={product} signedUrls={signedUrls} />
          {status === 'PENDING_PRICING' ? (
            <PricingReview productId={product.id} gstRate={await storedGstRate(product.id)} hasPhoto={product.variants.some((v) => v.is_active && v.images.length > 0)} />
          ) : (
            <>
              <p className="text-sm text-muted">This is back with Graphics. It returns to your list when they resubmit it.</p>
              <DeleteDraft productId={product.id} />
            </>
          )}
        </>
      ) : (
        <>
          <p className="text-sm text-muted">
            {status === 'PENDING_MEDIA'
              ? 'Add the photos, check the details, then publish it to the catalogue.'
              : status === 'PENDING_PRICING'
                ? 'Waiting for a manager to set the price. You can still change photos and details.'
                : 'Make the change, then send it for pricing again.'}
          </p>
          <MediaForm
            productId={product.id}
            skuCode={product.sku_code}
            initial={{ name: product.name, brand: product.brand, categories: product.categories, description: product.description ?? '', specs: specsFromJson(product.specs) }}
            tags={product.tags ?? []}
            variants={product.variants}
            signedUrls={signedUrls}
            categorySuggestions={await listCategories()}
            mode={status === 'PENDING_MEDIA' ? 'confirm' : status === 'CHANGES_REQUESTED' ? 'resubmit' : 'edit'}
            backHref="/pending"
          />
        </>
      )}
    </div>
  );
}

function Published({ id, name, live, canBrowse }: { id: string; name: string; live: boolean; canBrowse: boolean }) {
  return (
    <div className="mx-auto w-full max-w-2xl">
      <EmptyState
        icon={live ? <CheckCheck /> : <EyeOff />}
        title={live ? 'Live in Catalogue!' : 'Published, but switched off'}
        actions={
          <>
            {live && canBrowse ? (
              <Link href={`/products/${id}`} className={buttonVariants()}>
                View in Catalogue →
              </Link>
            ) : (
              <Link href={`/admin/products/${id}`} className={buttonVariants()}>
                Open the product
              </Link>
            )}
            <Link href="/pending" className={buttonVariants({ variant: 'outline' })}>
              Back to Pending
            </Link>
          </>
        }
      >
        {live ? `${name} now shows in the catalogue and search.` : `${name} is hidden from the catalogue and search.`}
      </EmptyState>
    </div>
  );
}

/** Only called for manage_products, whose RLS already covers the products table. */
async function storedGstRate(id: string): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase.from('products').select('gst_rate').eq('id', id).maybeSingle();
  return data ? Number(data.gst_rate) : 18;
}

/** What the person pricing needs to look at: photos per colour, categories, description and specifications. No price. */
function ProductFacts({ product, signedUrls }: { product: MediaProduct; signedUrls: Record<string, string> }) {
  const specs = specRows(product.specs);
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Colours and photos</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          {product.variants.map((v) => (
            <div key={v.id} className="min-w-0">
              <p className="flex items-center gap-2 text-sm font-semibold">
                <span className="size-3.5 shrink-0 rounded-full border border-line" style={{ background: v.color_hex || 'var(--tint)' }} />
                {v.color_name}
                <span className="truncate font-normal text-muted" translate="no">
                  {v.variant_sku}
                </span>
              </p>
              {v.images.length ? (
                <ul className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
                  {v.images.map((path, i) => (
                    <li key={path}>
                      <a href={signedUrls[path]} target="_blank" rel="noreferrer" className="press block aspect-square overflow-hidden rounded-field border border-line bg-paper">
                        <img src={signedUrls[path]} alt={`${product.name}, ${v.color_name}, photo ${i + 1}`} loading="lazy" className="size-full object-cover" />
                      </a>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2 inline-flex items-center gap-2 text-sm text-muted">
                  <ImageOff className="size-4" aria-hidden /> No photo yet
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Details</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4 text-sm">
          <p className="text-ink-2">{product.categories.join(', ')}</p>
          {product.description ? <p className="max-w-prose break-words whitespace-pre-line">{product.description}</p> : <p className="text-muted">No description yet.</p>}
          {specs.length ? (
            <dl className="divide-y divide-line border-t border-line">
              {specs.map((s) => (
                <div key={s.key} className="grid grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-3 py-2">
                  <dt className="break-words text-muted">{s.label}</dt>
                  <dd className="break-words">{s.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </CardContent>
      </Card>
    </>
  );
}
