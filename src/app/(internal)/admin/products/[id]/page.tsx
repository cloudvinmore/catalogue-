import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { notFound, redirect } from 'next/navigation';
import { z } from 'zod';
import { PageBackLink } from '@/components/page-back-link';
import { loadEditExtras } from '@/lib/product-extras';
import { requirePermission } from '@/lib/auth/session';
import { MEDIA_ACCESS, canAccess, canManagePromotions } from '@/lib/auth/permissions';
import { getAdminProduct, getProductForMedia, listCategories, signImagePaths } from '@/lib/products';
import { outOfStockVariantIds } from '@/lib/specs';
import { specsFromJson, type ProductInput } from '@/lib/validation/product';
import { createClient } from '@/lib/supabase/server';
import { AvailabilityCard } from '../availability-card';
import { PromoStockCard } from '../promo-stock-card';
import { ProductLifecycleCard } from '../product-lifecycle-card';
import { MediaForm } from '../media-form';
import { UpdateRequest, type OwnRequest } from '../update-request';
import { ProductForm } from '../product-form';
import { ProductQrCard } from '../product-qr-card';
import { safeAdminProductsReturn, withAdminProductsReturn } from '../return-href';
import { Alert } from '@/components/ui/card';

export const metadata: Metadata = { title: 'Edit product' };
export const dynamic = 'force-dynamic';

export default async function EditProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string; returnTo?: string | string[] }>;
}) {
  const profile = await requirePermission(MEDIA_ACCESS);
  const [{ id }, { created, returnTo }] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(id).success) notFound();
  const backHref = safeAdminProductsReturn(returnTo);

  if (!canAccess(profile, 'manage_products')) return <MediaEditor id={id} userId={profile.id} backHref={backHref} />;

  const [product, categories, extras] = await Promise.all([getAdminProduct(id), listCategories(), loadEditExtras(id, true)]);
  if (!product) notFound();
  // Waiting for a price or an approval, sent back or rejected: handled on the review screen, not in the full form.
  if (product.publish_status !== 'PUBLISHED' && product.publish_status !== 'PENDING_MEDIA') redirect(withAdminProductsReturn(`/pending/products/${id}`, backHref));

  const signedUrls = await signImagePaths(product.product_variants.flatMap((v) => v.images));
  const initial: ProductInput = {
    id: product.id,
    sku_code: product.sku_code,
    name: product.name,
    brand: product.brand,
    sub_brand: product.sub_brand ?? '',
    categories: product.categories,
    tags: product.tags,
    description: product.description ?? '',
    specs: specsFromJson(product.specs),
    manufacturer_info: product.manufacturer_info ?? '',
    dp_price: Number(product.dp_price),
    mrp_price: Number(product.mrp_price),
    gst_rate: Number(product.gst_rate),
    pieces_per_set: product.pieces_per_set,
    is_active: product.is_active,
    variants: product.product_variants.map((v) => ({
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

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div>
        <PageBackLink href={backHref} label="Products" />
        <h1 className="page-title">
          {product.name} <span className="block font-sans text-sm font-normal tracking-normal text-muted">{product.sku_code}</span>
        </h1>
      </div>
      {product.publish_status !== 'PUBLISHED' ? (
        <Alert>Waiting for a photo. It goes live in the catalogue once one is added.</Alert>
      ) : !product.is_active ? (
        <Alert tone="error">Hidden from the catalogue and search. Switch on “Visible in catalogue” at the end of this page to show it again.</Alert>
      ) : created === '1' ? (
        <Alert>
          Published to the catalogue.{' '}
          <Link href={`/products/${product.id}`} className="hit-44 font-semibold underline underline-offset-4">
            View in catalogue
          </Link>
        </Alert>
      ) : null}
      <ProductForm
        initial={initial}
        categorySuggestions={categories}
        signedUrls={signedUrls}
        status={product.publish_status}
        backHref={backHref}
        extras={extras}
        stock={
          <div className="flex flex-col gap-4">
            <AvailabilityCard
              key={String(product.is_active)}
              productId={product.id}
              productName={product.name}
              initial={initial.specs?.availability ?? ''}
              initialOutOfStockVariantIds={outOfStockVariantIds(product.specs)}
              variants={product.product_variants
                .filter((v) => v.is_active)
                .map((v) => ({
                  id: v.id,
                  variant_sku: v.variant_sku,
                  color_name: v.color_name,
                  color_hex: v.color_hex,
                  thumbUrl: v.images[0] ? (signedUrls[v.images[0]] ?? null) : null,
                }))}
            />
            {canManagePromotions(profile) ? (
              <PromoStockCard
                productId={product.id}
                productName={product.name}
                initialIsPromo={product.is_promo === true}
                initialDisplayFloor={product.promo_display_floor !== false}
                variants={product.product_variants
                  .filter((v) => v.is_active)
                  .map((v) => ({
                    id: v.id,
                    variant_sku: v.variant_sku,
                    color_name: v.color_name,
                    color_hex: v.color_hex,
                    promo_stock: typeof v.promo_stock === 'number' ? v.promo_stock : null,
                  }))}
              />
            ) : null}
          </div>
        }
        tools={
          <>
            <ProductQrCard
              productName={product.name}
              skuCode={product.sku_code}
              brand={product.brand}
              subBrand={product.sub_brand}
              piecesPerSet={product.pieces_per_set}
              variants={product.product_variants.map((v) => ({
                id: v.id,
                variant_sku: v.variant_sku,
                color_name: v.color_name,
                color_hex: v.color_hex,
              }))}
              justCreated={created === '1'}
            />
            {product.publish_status === 'PUBLISHED' ? (
              <ProductLifecycleCard productId={product.id} name={product.name} sku={product.sku_code} hidden={!product.is_active} backHref={backHref} />
            ) : null}
          </>
        }
      />
    </div>
  );
}

/** manage_media without manage_products: the price-free editor. Nothing on this path reads a price column. */
async function MediaEditor({ id, userId, backHref }: { id: string; userId: string; backHref: string }) {
  const [product, categories, pending, extras] = await Promise.all([getProductForMedia(id), listCategories(), ownRequest(id, userId), loadEditExtras(id, false)]);
  if (!product) notFound();
  if (product.publish_status !== 'PUBLISHED') redirect(withAdminProductsReturn(`/pending/products/${id}`, backHref));
  const signedUrls = await signImagePaths(product.variants.flatMap((v) => v.images));

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-4">
      <div>
        <PageBackLink href={backHref} label="Products" />
        <h1 className="page-title">
          {product.name} <span className="block font-sans text-sm font-normal tracking-normal text-muted">{product.sku_code}</span>
        </h1>
      </div>
      <MediaForm
        productId={product.id}
        skuCode={product.sku_code}
        initial={{ name: product.name, brand: product.brand, categories: product.categories, description: product.description ?? '', specs: specsFromJson(product.specs) }}
        tags={product.tags ?? []}
        variants={product.variants}
        signedUrls={signedUrls}
        categorySuggestions={categories}
        backHref={backHref}
        extras={extras}
      />
      <UpdateRequest productId={product.id} categorySuggestions={categories} pending={pending} />
      <ProductQrCard
        productName={product.name}
        skuCode={product.sku_code}
        brand={product.brand}
        subBrand={product.sub_brand}
        piecesPerSet={product.pieces_per_set ?? 1}
        variants={product.variants.filter((v) => v.is_active).map((v) => ({ id: v.id, variant_sku: v.variant_sku, color_name: v.color_name, color_hex: v.color_hex }))}
      />
    </div>
  );
}

/** This person's own waiting change request, if any (RLS shows them no one else's). */
async function ownRequest(productId: string, userId: string): Promise<OwnRequest | null> {
  const supabase = await createClient();
  const { data } = await supabase
    .from('product_update_requests')
    .select('proposed_changes, note')
    .eq('product_id', productId)
    .eq('submitted_by', userId)
    .eq('status', 'PENDING')
    .maybeSingle();
  return data ? { proposed: data.proposed_changes as OwnRequest['proposed'], note: data.note as string | null } : null;
}
