import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getViewer } from '@/lib/catalogue';
import { canAccess } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { SKU_RE } from '@/lib/qr/payload';
import { ClaimForm, type ClaimProduct } from './claim-form';

export const metadata: Metadata = { title: 'Log a claim' };

/** Reached from a scanned product (?sku=) or directly. Lookups use the price-free views only. */
export default async function NewClaimPage({ searchParams }: { searchParams: Promise<{ sku?: string }> }) {
  const [{ sku: raw }, viewer] = await Promise.all([searchParams, getViewer()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'log_claims')) redirect('/?denied=1');

  const sku = raw?.trim().toUpperCase() ?? '';
  let product: ClaimProduct | null = null;
  if (SKU_RE.test(sku)) {
    const supabase = await createClient();
    const { data: v } = await supabase.from('product_variants_public').select('product_id, color_name, color_hex').eq('variant_sku', sku).maybeSingle();
    const { data: p } = v
      ? await supabase.from('products_public').select('name, sku_code').eq('id', v.product_id).maybeSingle()
      : await supabase.from('products_public').select('name, sku_code').eq('sku_code', sku).maybeSingle();
    if (p) product = { sku, name: p.name, productSku: p.sku_code, colorName: v?.color_name ?? null, colorHex: v?.color_hex ?? null };
  }

  return (
    <div className="mx-auto flex max-w-xl flex-col gap-4">
      <div>
        <h1 className="text-xl font-bold">Log damage / return claim</h1>
        <p className="text-sm text-muted">Photos and notes go to the admin for review.</p>
      </div>
      <ClaimForm
        userId={viewer.profile.id}
        initialSku={sku}
        product={product}
        canLinkCustomer={canAccess(viewer.profile, 'manage_customers')}
        defaultCustomer={viewer.customer ? { id: viewer.customer.customerId, name: viewer.customer.business_name || viewer.customer.full_name } : null}
      />
    </div>
  );
}
