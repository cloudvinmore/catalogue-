import 'server-only';
import { assertPriceFree } from '@/lib/price-guard';
import { signThumbPaths } from '@/lib/products';
import { createClient } from '@/lib/supabase/server';
import type { Brand } from '@/lib/types';
import type { TracedProduct } from './shared';
import { productRefCode, staffProductRefCode } from './trace-code';

/*
 * The product half of a traced reference, for /admin/dealers and /admin/employees. Read with the caller's own session, never the
 * service role. `published` (an approver who is not the owner) reads the price-free views: published, switched-on products, the
 * same ones a dealer can have had on screen. `all` (the owner) reads the products table itself, so a product that was hidden,
 * discontinued or never published after a photo of it was taken still resolves. Only id, SKU, name, brand and a photo path are
 * selected, never a price column.
 */

type Row = { id: string; sku_code: string; name: string; brand: Brand };
export type TraceScope = 'published' | 'all';
/** One login to match: a dealer (`dealer-ref:`) or a staff member (`staff-ref:`). Brands only steer a dealer's tie-break. */
export type TraceLogin = { code: string; kind: 'dealer' | 'staff'; brands: readonly Brand[] };
const PAGE = 1000;

async function allProducts(scope: TraceScope): Promise<Row[]> {
  const supabase = await createClient();
  const rows: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(scope === 'all' ? 'products' : 'products_public')
      .select('id, sku_code, name, brand')
      .order('id')
      .range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    rows.push(...((data ?? []) as Row[]));
    if ((data?.length ?? 0) < PAGE) return rows;
  }
}

async function thumbnails(ids: string[], scope: TraceScope): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const { data, error } = await (await createClient())
    .from(scope === 'all' ? 'product_variants' : 'product_variants_public')
    .select('product_id, images, is_hero')
    .in('product_id', ids)
    .order('is_hero', { ascending: false })
    .order('variant_sku');
  if (error) throw new Error(error.message);
  const paths = new Map<string, string>();
  for (const v of (data ?? []) as { product_id: string; images: string[] | null }[]) {
    if (!paths.has(v.product_id) && v.images?.[0]) paths.set(v.product_id, v.images[0]);
  }
  // A missing picture must not hide the match itself.
  const urls = paths.size ? await signThumbPaths([...paths.values()]).catch(() => ({}) as Record<string, string>) : {};
  for (const [id, path] of paths) if (urls[path]) out.set(id, urls[path]);
  return out;
}

/** Map key of one login: a dealer and a staff member may print the same characters, and are different logins. */
export const traceKey = (login: { kind: 'dealer' | 'staff'; code: string }) => `${login.kind}:${login.code}`;

/**
 * For each login, the products whose four characters are `product`. Where two products share them, both are returned; for a
 * dealer a match inside the firm's brands wins over one outside (brands may have changed since the photo, so outside is still
 * shown alone).
 */
export async function matchRefProducts(logins: TraceLogin[], product: string, scope: TraceScope = 'published'): Promise<Map<string, TracedProduct[]>> {
  const out = new Map<string, TracedProduct[]>();
  if (!logins.length) return out;
  const products = await allProducts(scope);
  const matched = new Map<string, Row[]>();
  for (const login of logins) {
    const refOf = login.kind === 'staff' ? staffProductRefCode : productRefCode;
    const hits = products.filter((p) => refOf(login.code, p.id) === product);
    const own = login.kind === 'dealer' ? hits.filter((p) => login.brands.includes(p.brand)) : hits;
    matched.set(traceKey(login), own.length ? own : hits);
  }
  const thumbs = await thumbnails([...new Set([...matched.values()].flat().map((p) => p.id))], scope);
  for (const [key, rows] of matched) {
    out.set(
      key,
      rows.map((p) => ({ id: p.id, sku: p.sku_code, name: p.name, thumbUrl: thumbs.get(p.id) ?? null })),
    );
  }
  return assertPriceFree(out, 'traced products');
}
