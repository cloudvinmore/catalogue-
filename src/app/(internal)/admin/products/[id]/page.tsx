import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getAdminProduct, listCategories, signImagePaths } from '@/lib/products';
import { specsFromJson, type ProductInput } from '@/lib/validation/product';
import { ProductForm } from '../product-form';

export const metadata: Metadata = { title: 'Edit product' };

export default async function EditProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!z.string().uuid().safeParse(id).success) notFound();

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
      <h1 className="text-xl font-bold">
        {product.name} <span className="font-normal text-muted">{product.sku_code}</span>
      </h1>
      <ProductForm initial={initial} categorySuggestions={categories} signedUrls={signedUrls} />
    </div>
  );
}
