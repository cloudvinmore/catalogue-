import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { notFound, redirect } from 'next/navigation';
import { CheckCheck, EyeOff } from 'lucide-react';
import { z } from 'zod';
import { PageBackLink } from '@/components/page-back-link';
import { StatusDot } from '@/components/ledger';
import { BrandBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { loadEditExtras } from '@/lib/product-extras';
import { getProductForMedia, getProductSubmission, listCategories, signImagePaths } from '@/lib/products';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';
import { createClient } from '@/lib/supabase/server';
import { specsFromJson, type ProductInput } from '@/lib/validation/product';
import { MediaForm } from '../../../admin/products/media-form';
import { ProductForm } from '../../../admin/products/product-form';
import { parseAdminProductsReturn, withAdminProductsReturn } from '../../../admin/products/return-href';
import { DeleteDraft, PricingReview } from './pricing-review';
import { ProductFacts } from './product-facts';
import { SubmissionReview } from './submission-review';

export const metadata: Metadata = { title: 'Pending product' };
export const dynamic = 'force-dynamic';

/**
 * One product on its way to the catalogue (018, 039). Waiting for photos: the price-free editor. Waiting for approval: the
 * review screen for manage_products, the full submission form for whoever sent it. Waiting for a price: priced here by
 * manage_products. Prices are read only for manage_products (RLS) or through get_product_submission, which shows a
 * media-only person their own unpublished product and nobody else's. Once published, the page says so: publishing
 * re-renders it, and it must not move on by itself.
 */
export default async function PendingProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ returnTo?: string | string[] }>;
}) {
  const profile = await requirePermission(MEDIA_ACCESS);
  const [{ id }, { returnTo }] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(id).success) notFound();
  const fromProducts = parseAdminProductsReturn(returnTo);
  const product = await getProductForMedia(id);
  if (!product) notFound();
  if (product.publish_status === 'PUBLISHED') {
    return <Published id={id} name={product.name} live={product.is_active} canBrowse={canAccess(profile, 'view_catalogue')} fromProducts={fromProducts} />;
  }

  const approver = canAccess(profile, 'manage_products');
  const status = product.publish_status;
  // A product waiting for photos already has its price: the owner and managers get the full editor. Anyone else doing photos
  // gets the price-free editor, catalogue editors included.
  const leader = profile.role === 'super_admin' || profile.role === 'manager';
  if (approver && leader && status === 'PENDING_MEDIA') {
    redirect(fromProducts ? withAdminProductsReturn(`/admin/products/${id}`, fromProducts) : `/admin/products/${id}`);
  }

  const header = (
    <div className="flex flex-col items-start gap-2">
      <PageBackLink href={fromProducts ?? '/pending'} label={fromProducts ? 'Products' : 'Pending'} className="mb-0" />
      <h1 className="page-title text-balance">{product.name}</h1>
      <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
        <span translate="no">{product.sku_code}</span>
        <BrandBadge brand={product.brand} subBrand={product.sub_brand} />
        <StatusDot dot={PUBLISH_DOT[status]}>{PUBLISH_LABEL[status]}</StatusDot>
      </p>
    </div>
  );
  const note = product.review_note ? (
    <Alert tone="error">
      <span className="font-semibold">{status === 'REJECTED' ? 'Rejected:' : 'Manager’s note:'}</span> {product.review_note}
    </Alert>
  ) : null;
  const page = (children: React.ReactNode) => (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      {header}
      {status === 'CHANGES_REQUESTED' || status === 'REJECTED' ? note : null}
      {children}
    </div>
  );

  if (status === 'PENDING_MEDIA') {
    return page(
      <>
        <p className="text-sm text-muted">
          {approver ? 'Add the photos, check the details, then publish it to the catalogue.' : 'Add the photos, check the details, then send it for Manager approval.'}
        </p>
        <MediaForm
          productId={product.id}
          skuCode={product.sku_code}
          initial={{ name: product.name, brand: product.brand, categories: product.categories, description: product.description ?? '', specs: specsFromJson(product.specs) }}
          tags={product.tags ?? []}
          variants={product.variants}
          signedUrls={await signImagePaths(product.variants.flatMap((v) => v.images))}
          categorySuggestions={await listCategories()}
          mode="confirm"
          approval={!approver}
          backHref={fromProducts ?? '/pending'}
          extras={await loadEditExtras(product.id, false)}
        />
      </>,
    );
  }

  if (approver) {
    if (status === 'PENDING_APPROVAL') return page(<SubmissionReview id={id} />);
    const signedUrls = await signImagePaths(product.variants.flatMap((v) => v.images));
    return page(
      <>
        <ProductFacts product={product} signedUrls={signedUrls} />
        {status === 'PENDING_PRICING' ? (
          <PricingReview productId={product.id} gstRate={await storedGstRate(product.id)} hasPhoto={product.variants.some((v) => v.is_active && v.images.length > 0)} />
        ) : (
          <>
            <p className="text-sm text-muted">
              {status === 'REJECTED' ? 'This submission was rejected and stays out of the catalogue.' : 'This is back with the person who sent it. It returns to your list when they resubmit it.'}
            </p>
            <DeleteDraft productId={product.id} />
          </>
        )}
      </>,
    );
  }

  // Without manage_products: your own (or nobody's) unpublished product, edited with its prices and sent for approval.
  const own = status === 'REJECTED' ? null : await getProductSubmission(id);
  if (!own) {
    // Read-only and price-free (getProductForMedia carries no price column): photos, colours, categories, description and specs.
    const signedUrls = await signImagePaths(product.variants.flatMap((v) => v.images));
    return page(
      <>
        <p className="text-sm text-muted">{status === 'REJECTED' ? 'This submission was rejected and cannot be sent again.' : 'Someone else sent this one. They and the Manager can change it.'}</p>
        <ProductFacts product={product} signedUrls={signedUrls} />
      </>,
    );
  }
  // (054) Someone else typed these prices (a Manager priced it, or it was theirs): the form would start blank and a resubmit
  // would send GST 0 and colour deltas 0, so it is not offered.
  if (own.prices_visible === false) {
    return page(<p className="text-sm text-muted">A Manager set the prices on this product. Ask them to send it on.</p>);
  }
  const price = (n: number | null) => (Number(n) > 0 ? Number(n) : Number.NaN);
  const initial: ProductInput = {
    id: own.id,
    sku_code: own.sku_code,
    name: own.name,
    brand: own.brand,
    sub_brand: own.sub_brand ?? '',
    categories: own.categories,
    tags: own.tags,
    description: own.description ?? '',
    specs: specsFromJson(own.specs),
    manufacturer_info: own.manufacturer_info ?? '',
    mrp_price: price(own.mrp_price),
    dp_price: price(own.dp_price),
    gst_rate: Number(own.gst_rate),
    pieces_per_set: own.pieces_per_set,
    is_active: false,
    variants: own.variants.map((v) => ({
      id: v.id,
      variant_sku: v.variant_sku,
      color_name: v.color_name,
      color_hex: v.color_hex ?? '',
      price_delta: Number(v.price_delta),
      images: v.images,
      is_hero: v.is_hero,
      is_active: v.is_active,
    })),
  };
  return page(
    <ProductForm
      initial={initial}
      categorySuggestions={await listCategories()}
      signedUrls={await signImagePaths(own.variants.flatMap((v) => v.images))}
      status={status}
      extras={await loadEditExtras(own.id, false)}
      mode="approval"
      backHref={fromProducts ?? '/pending?tab=mine'}
    />,
  );
}

function Published({ id, name, live, canBrowse, fromProducts }: { id: string; name: string; live: boolean; canBrowse: boolean; fromProducts: string | null }) {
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
              <Link href={fromProducts ? withAdminProductsReturn(`/admin/products/${id}`, fromProducts) : `/admin/products/${id}`} className={buttonVariants()}>
                Open the product
              </Link>
            )}
            <Link href={fromProducts ?? '/pending'} className={buttonVariants({ variant: 'outline' })}>
              {fromProducts ? 'Back to Products' : 'Back to Pending'}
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
