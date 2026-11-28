import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { Pencil, ScanLine } from 'lucide-react';
import { getSessionProfile } from '@/lib/auth/session';
import { can } from '@/lib/auth/roles';
import { createClient } from '@/lib/supabase/server';
import { signImagePaths } from '@/lib/products';
import { SKU_RE } from '@/lib/qr/payload';
import type { Brand, PublicProduct, PublicVariant } from '@/lib/types';
import { BrandBadge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';

export const metadata: Metadata = { title: 'Product' };

/**
 * QR resolver. Auth is enforced by middleware + the (internal) layout.
 * Always reads the PRICE-FREE views, so it is safe for every role; the priced
 * product page for sales arrives in Milestone 3.
 */
export default async function SkuPage({ params }: { params: Promise<{ sku: string }> }) {
  const { sku: raw } = await params;
  const sku = decodeURIComponent(raw).toUpperCase();
  if (!SKU_RE.test(sku)) notFound();

  const supabase = await createClient();
  const profile = await getSessionProfile();

  // A sticker carries either a colour SKU or a product SKU.
  const { data: variantHit } = await supabase.from('product_variants_public').select('product_id').eq('variant_sku', sku).maybeSingle();
  const productQuery = supabase.from('products_public').select('*');
  const { data: product } = variantHit
    ? await productQuery.eq('id', variantHit.product_id).maybeSingle()
    : await productQuery.eq('sku_code', sku).maybeSingle();
  if (!product) notFound();

  const p = product as PublicProduct;
  const { data: variantRows } = await supabase.from('product_variants_public').select('*').eq('product_id', p.id).order('is_hero', { ascending: false });
  const variants = (variantRows ?? []) as PublicVariant[];
  const active = variants.find((v) => v.variant_sku === sku) ?? variants.find((v) => v.is_hero) ?? variants[0];
  const urls = await signImagePaths(active?.images ?? []);
  const specs = Object.entries(p.specs ?? {}).filter(([, v]) => v);

  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <div className="aspect-square overflow-hidden rounded-lg border border-line bg-surface">
            {active?.images[0] && urls[active.images[0]] ? (
              <img src={urls[active.images[0]]} alt={`${p.name} in ${active.color_name}`} className="size-full object-contain" />
            ) : (
              <div className="flex size-full items-center justify-center text-sm text-muted">No photo yet</div>
            )}
          </div>
          {active && active.images.length > 1 ? (
            <div className="flex gap-2 overflow-x-auto">
              {active.images.slice(1).map((path) =>
                urls[path] ? <img key={path} src={urls[path]} alt="" className="size-16 shrink-0 rounded-md border border-line object-cover" /> : null,
              )}
            </div>
          ) : null}
        </div>

        <div className="flex flex-col gap-3">
          <BrandBadge brand={p.brand as Brand} subBrand={p.sub_brand} className="self-start" />
          <h1 className="text-2xl font-bold tracking-tight">{p.name}</h1>
          <p className="text-sm text-muted">
            {active ? active.variant_sku : p.sku_code} · {p.categories.join(', ')}
          </p>
          {variants.length ? (
            <div className="flex flex-wrap gap-2">
              {variants.map((v) => (
                <Link
                  key={v.id}
                  href={`/p/${encodeURIComponent(v.variant_sku)}`}
                  aria-current={v.id === active?.id ? 'true' : undefined}
                  className="flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1 text-sm aria-[current=true]:border-ink aria-[current=true]:font-semibold"
                >
                  <span className="size-4 rounded-full border border-line" style={{ background: v.color_hex ?? '#ccc' }} />
                  {v.color_name}
                </Link>
              ))}
            </div>
          ) : null}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted">Pieces per set</dt>
            <dd>{p.pieces_per_set}</dd>
            {specs.map(([k, v]) => (
              <div key={k} className="contents">
                <dt className="text-muted capitalize">{k.replace(/_/g, ' ')}</dt>
                <dd>{String(v)}</dd>
              </div>
            ))}
          </dl>
          {p.description ? <p className="text-sm">{p.description}</p> : null}
          <div className="flex flex-wrap gap-2 pt-2">
            <Link href="/scan" className={buttonVariants({ variant: 'outline' })}>
              <ScanLine /> Scan next
            </Link>
            {can(profile?.role, 'manageProducts') ? (
              <Link href={`/admin/products/${p.id}`} className={buttonVariants({ variant: 'dark' })}>
                <Pencil /> Edit product
              </Link>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
