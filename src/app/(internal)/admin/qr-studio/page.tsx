import type { Metadata } from 'next';
import { PageBackLink } from '@/components/page-back-link';
import { createClient } from '@/lib/supabase/server';
import { MEDIA_ACCESS } from '@/lib/auth/permissions';
import { requirePermission } from '@/lib/auth/session';
import { listPublicVariants, signThumbPaths } from '@/lib/products';
import { normalizePhone } from '@/lib/validation/employee';
import type { Brand } from '@/lib/types';
import { QrStudio, type StudioProduct } from './qr-studio';

export const metadata: Metadata = { title: 'QR stickers' };

/** Owner, catalogue editors and media people (stickers and tent cards carry no price). */
export default async function QrStudioPage() {
  const profile = await requirePermission(MEDIA_ACCESS);
  const supabase = await createClient();
  // Price-free views: the studio never needs prices.
  const [{ data: products }, variants, { data: company }] = await Promise.all([
    supabase.from('products_public').select('id, sku_code, name, brand, sub_brand, categories, pieces_per_set').order('sku_code').limit(2000),
    listPublicVariants(),
    // The company phone prefills the tent-card WhatsApp number only when this person's session can already read it (RLS decides).
    supabase.from('app_settings').select('value').eq('key', 'company_profile').maybeSingle(),
  ]);
  const phone = normalizePhone(String((company?.value as { phone?: unknown } | null)?.phone ?? '').trim());
  const companyPhone = /^[6-9][0-9]{9}$/.test(phone) ? phone : '';

  const byProduct = new Map<string, StudioProduct['variants']>();
  const cover = new Map<string, string>();
  for (const v of variants) {
    const list = byProduct.get(v.product_id) ?? [];
    list.push({ id: v.id, variant_sku: v.variant_sku, color_name: v.color_name, color_hex: v.color_hex });
    byProduct.set(v.product_id, list);
    if (v.images?.[0] && (v.is_hero || !cover.has(v.product_id))) cover.set(v.product_id, v.images[0]);
  }
  // Sign only the first 40 cover photos upfront; QrStudio signs additional filtered rows on demand.
  const firstPaths = (products ?? [])
    .slice(0, 40)
    .map((p) => cover.get(p.id))
    .filter((x): x is string => Boolean(x));
  const urls = await signThumbPaths([...new Set(firstPaths)]);
  const data: StudioProduct[] = (products ?? []).map((p) => ({
    id: p.id,
    sku_code: p.sku_code,
    name: p.name,
    brand: p.brand as Brand,
    sub_brand: p.sub_brand,
    categories: p.categories,
    pieces_per_set: p.pieces_per_set,
    thumbUrl: urls[cover.get(p.id) ?? ''] ?? null,
    variants: byProduct.get(p.id) ?? [],
  }));

  return (
    <div className="flex flex-col gap-4 md:pb-24 lg:pb-10">
      <div>
        {profile.role === 'super_admin' ? <PageBackLink href="/admin" label="Admin" /> : null}
        <h1 className="page-title">QR stickers</h1>
        <p className="mt-1.5 text-pretty text-sm text-muted">
          Choose products, then print stickers for the furniture or table cards for visitors.
        </p>
      </div>
      <QrStudio products={data} companyPhone={companyPhone} />
    </div>
  );
}
