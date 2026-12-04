import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { requirePermission } from '@/lib/auth/session';
import { MEDIA_ACCESS, canAccess } from '@/lib/auth/permissions';
import { formatINR } from '@/lib/money';
import { getAdminProduct, listCategories, listMediaProducts, signImagePaths } from '@/lib/products';
import { specsFromJson, type ProductInput } from '@/lib/validation/product';
import { MediaForm } from '../media-form';
import { ProductForm } from '../product-form';
import { ProductQrCard } from '../product-qr-card';

export const metadata: Metadata = { title: 'Edit product' };

export default async function EditProductPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ created?: string }>;
}) {
  const profile = await requirePermission(MEDIA_ACCESS);
  const [{ id }, { created }] = await Promise.all([params, searchParams]);
  if (!z.string().uuid().safeParse(id).success) notFound();

  if (!canAccess(profile, 'manage_products')) return <MediaEditor id={id} access={profile.permissions} />;

  const [product, categories] = await Promise.all([getAdminProduct(id), listCategories()]);
  if (!product) notFound();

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
    <div className="flex flex-col gap-4">
      <h1 className="page-title">
        {product.name} <span className="font-sans text-base font-medium tracking-normal text-muted">{product.sku_code}</span>
      </h1>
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
      <ProductForm initial={initial} categorySuggestions={categories} signedUrls={signedUrls} />
    </div>
  );
}

/** manage_media without manage_products: read-only facts (prices only if the flags allow), then the media editor. */
async function MediaEditor({ id, access }: { id: string; access: { view_mrp: boolean; view_dp: boolean } }) {
  const [product] = await listMediaProducts(access, { id });
  if (!product) notFound();
  const signedUrls = await signImagePaths(product.product_variants.flatMap((v) => v.images));

  return (
    <div className="flex flex-col gap-4">
      <h1 className="page-title">
        {product.name} <span className="font-sans text-base font-medium tracking-normal text-muted">{product.sku_code}</span>
      </h1>
      <p className="text-sm text-muted">
        You can change photos, the main colour, description and specifications. Prices, SKUs and visibility are set by whoever manages products.
      </p>
      {product.mrp_price != null ? (
        <p className="text-sm">
          {product.dp_price != null ? `DP ${formatINR(product.dp_price, { whole: true })} · ` : ''}MRP {formatINR(product.mrp_price, { whole: true })}
        </p>
      ) : null}
      <MediaForm
        productId={product.id}
        skuCode={product.sku_code}
        brand={product.brand}
        description={product.description ?? ''}
        specs={specsFromJson(product.specs)}
        variants={product.product_variants.map((v) => ({ id: v.id, variant_sku: v.variant_sku, color_name: v.color_name, color_hex: v.color_hex, images: v.images, is_hero: v.is_hero }))}
        signedUrls={signedUrls}
      />
    </div>
  );
}
