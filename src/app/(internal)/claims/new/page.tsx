import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import { SKU_RE } from '@/lib/qr/payload';
import { ClaimForm, type ClaimProduct } from './claim-form';

export const metadata: Metadata = { title: 'Log a claim' };

/**
 * Reached from a scanned product (?sku=, product or colour SKU) or directly (find the product by name and tap its colour).
 * Lookups use the price-free views only, and the product handed to the form passes assertPriceFree.
 */
export default async function NewClaimPage({ searchParams }: { searchParams: Promise<{ sku?: string }> }) {
  const [{ sku: raw }, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'log_claims')) redirect('/?denied=1');

  const sku = raw?.trim().toUpperCase() ?? '';
  let product: ClaimProduct | null = null;
  if (SKU_RE.test(sku)) {
    const supabase = await createClient();
    const { data: v } = await supabase.from('product_variants_public').select('product_id').eq('variant_sku', sku).maybeSingle();
    const { data: p } = v
      ? await supabase.from('products_public').select('id, name, sku_code, brand').eq('id', v.product_id).maybeSingle()
      : await supabase.from('products_public').select('id, name, sku_code, brand').eq('sku_code', sku).maybeSingle();
    if (p) {
      const { data: colours } = await supabase
        .from('product_variants_public')
        .select('variant_sku, color_name, color_hex, images, is_hero')
        .eq('product_id', p.id)
        .order('is_hero', { ascending: false })
        .order('variant_sku');
      const list = (colours ?? []) as { variant_sku: string; color_name: string; color_hex: string | null; images: string[] }[];
      const urls = await signImagePaths(list.map((c) => c.images[0]).filter(Boolean));
      product = assertPriceFree(
        {
          id: p.id,
          name: p.name,
          sku_code: p.sku_code,
          brand: p.brand,
          thumbUrl: list[0]?.images[0] ? urls[list[0].images[0]] ?? null : null,
          colours: list.map((c) => ({ variant_sku: c.variant_sku, color_name: c.color_name, color_hex: c.color_hex, thumbUrl: c.images[0] ? urls[c.images[0]] ?? null : null })),
          // A colour SKU (sticker on a box of one colour) arrives already chosen.
          colourSku: v ? sku : list.length === 1 ? list[0].variant_sku : null,
        },
        'claim product',
      );
    }
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div>
        <h1 className="page-title">Log damage / return claim</h1>
        <p className="text-sm text-muted">Photos, an optional short video and notes go to the admin for review.</p>
      </div>
      <ClaimForm
        userId={viewer.profile.id}
        initialSku={product ? '' : sku}
        product={product}
        canSearch={canAccess(viewer.profile, 'view_catalogue')}
        canLinkCustomer={canAccess(viewer.profile, 'manage_customers')}
        defaultCustomer={viewer.customer ? { id: viewer.customer.customerId, name: viewer.customer.business_name || viewer.customer.full_name } : null}
      />
    </div>
  );
}
