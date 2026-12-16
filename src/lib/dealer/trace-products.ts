import 'server-only';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';
import type { TracedProduct } from './shared';
import { productRefCode } from './trace-code';

/*
 * The product half of a traced reference, for /admin/dealers. Read with the approver's own session from the price-free views,
 * so it covers published, switched-on products: the same ones a dealer can have had on screen.
 */

type Row = { id: string; sku_code: string; name: string; brand: Brand };
const PAGE = 1000;

async function allProducts(): Promise<Row[]> {
  const supabase = await createClient();
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase.from('products_public').select('id, sku_code, name, brand').order('id').range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as Row[]));
    if ((data?.length ?? 0) < PAGE) return rows;
  }
}

async function thumbnails(ids: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const { data, error } = await (await createClient()).from('product_variants_public').select('product_id, images, is_hero').in('product_id', ids).order('is_hero', { ascending: false }).order('variant_sku');
  if (error) throw new Error(error.message);
  const paths = new Map<string, string>();
  for (const v of (data ?? []) as { product_id: string; images: string[] | null }[]) {
    if (!paths.has(v.product_id) && v.images?.[0]) paths.set(v.product_id, v.images[0]);
  }
  // A missing picture must not hide the match itself.
  const urls = paths.size ? await signImagePaths([...paths.values()]).catch(() => ({}) as Record<string, string>) : {};
  for (const [id, path] of paths) if (urls[path]) out.set(id, urls[path]);
  return out;
}

/**
 * For each login, the products whose four characters are `product`. Where two products share them, both are returned; a match
 * inside the firm's brands wins over one outside (brands may have changed since the photo, so outside is still shown alone).
 */
export async function matchRefProducts(logins: { code: string; brands: readonly Brand[] }[], product: string): Promise<Map<string, TracedProduct[]>> {
  const out = new Map<string, TracedProduct[]>();
  if (!logins.length) return out;
  const products = await allProducts();
  const matched = new Map<string, Row[]>();
  for (const login of logins) {
    const hits = products.filter((p) => productRefCode(login.code, p.id) === product);
    const own = hits.filter((p) => login.brands.includes(p.brand));
    matched.set(login.code, own.length ? own : hits);
  }
  const thumbs = await thumbnails([...new Set([...matched.values()].flat().map((p) => p.id))]);
  for (const [code, rows] of matched) {
    out.set(
      code,
      rows.map((p) => ({ id: p.id, sku: p.sku_code, name: p.name, thumbUrl: thumbs.get(p.id) ?? null })),
    );
  }
  return assertPriceFree(out, 'traced products');
}
