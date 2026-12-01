import type { Metadata } from 'next';
import { createClient } from '@/lib/supabase/server';
import { requirePermission } from '@/lib/auth/session';
import { APP_URL } from '@/lib/env';
import type { Brand } from '@/lib/types';
import { QrStudio, type StudioProduct } from './qr-studio';

export const metadata: Metadata = { title: 'QR stickers' };

/** Owner and catalogue editors (manage_products). */
export default async function QrStudioPage() {
  await requirePermission('manage_products');
  const supabase = await createClient();
  // Price-free views: the studio never needs prices.
  const [{ data: products }, { data: variants }] = await Promise.all([
    supabase.from('products_public').select('id, sku_code, name, brand, sub_brand, pieces_per_set').order('sku_code').limit(2000),
    supabase.from('product_variants_public').select('id, product_id, variant_sku, color_name, color_hex, is_hero').order('variant_sku').limit(10000),
  ]);

  const byProduct = new Map<string, StudioProduct['variants']>();
  for (const v of variants ?? []) {
    const list = byProduct.get(v.product_id) ?? [];
    list.push({ id: v.id, variant_sku: v.variant_sku, color_name: v.color_name, color_hex: v.color_hex });
    byProduct.set(v.product_id, list);
  }
  const data: StudioProduct[] = (products ?? []).map((p) => ({
    id: p.id,
    sku_code: p.sku_code,
    name: p.name,
    brand: p.brand as Brand,
    sub_brand: p.sub_brand,
    pieces_per_set: p.pieces_per_set,
    variants: byProduct.get(p.id) ?? [],
  }));

  return (
    <div className="flex flex-col gap-4">
      <div>
        <h1 className="page-title">QR stickers</h1>
        <p className="text-sm text-muted">
          Stickers open <span className="font-medium text-ink">{APP_URL}/p/&lt;SKU&gt;</span>. Only signed-in staff can see the product; anyone else
          lands on the sign-in page.
        </p>
      </div>
      <QrStudio products={data} appUrl={APP_URL} />
    </div>
  );
}
