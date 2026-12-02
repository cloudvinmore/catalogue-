import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { assertPriceFree } from '@/lib/price-guard';
import { signImagePaths } from '@/lib/products';
import type { ClaimableOrder, ClaimableOrderItem } from '@/lib/validation/claim';

type RpcItem = {
  order_item_id: string;
  product_id: string | null;
  variant_id: string | null;
  product_name: string;
  variant_sku: string;
  color_name: string | null;
  quantity: number;
  image_path?: string | null;
};

type RpcOrderRow = {
  order_id: string;
  doc_number: string;
  delivered_at: string;
  customer_id: string;
  customer_name: string;
  business_name: string | null;
  items: RpcItem[] | null;
};

/**
 * Delivered PI orders & items eligible for return/damage claims.
 * Powered by the price-free `search_claimable_orders` SECURITY DEFINER RPC so staff
 * with `log_claims` (including warehouse) never receive pricing, tax, or customer PII tables.
 */
export async function listClaimableOrders(opts: {
  customerId?: string | null;
  q?: string | null;
  sku?: string | null;
} = {}): Promise<ClaimableOrder[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('search_claimable_orders', {
    p_customer_id: opts.customerId ?? null,
    p_query: opts.q?.trim() ? opts.q.trim().slice(0, 60) : null,
    p_sku: opts.sku?.trim() ? opts.sku.trim().toUpperCase().slice(0, 50) : null,
    p_limit: 30,
  });
  if (error) throw new Error(error.message);

  const rows = ((data ?? []) as RpcOrderRow[]).filter((r) => Array.isArray(r.items) && r.items.length > 0);
  const paths = rows.flatMap((r) => (r.items ?? []).map((i) => i.image_path).filter((p): p is string => Boolean(p)));
  const urls = paths.length ? await signImagePaths(paths) : {};

  const orders: ClaimableOrder[] = rows.map((r) => ({
    order_id: r.order_id,
    doc_number: r.doc_number,
    delivered_at: r.delivered_at,
    customer_id: r.customer_id,
    customer_name: r.customer_name,
    business_name: r.business_name ?? null,
    items: (r.items ?? []).map(
      (i): ClaimableOrderItem => ({
        order_item_id: i.order_item_id,
        product_id: i.product_id ?? null,
        variant_id: i.variant_id ?? null,
        product_name: i.product_name,
        variant_sku: i.variant_sku,
        color_name: i.color_name ?? null,
        quantity: Number(i.quantity ?? 1),
        image_url: i.image_path ? (urls[i.image_path] ?? null) : null,
      }),
    ),
  }));

  return assertPriceFree(orders, 'listClaimableOrders');
}

export type ClaimLinkMeta = {
  orderDocNumber: string | null;
  customerLabel: string | null;
  productName: string | null;
};

/**
 * Resolves display-only labels (PI number, customer label, product name) for claims already loaded via RLS
 * on `/claims`, through the `claim_link_labels` RPC (it re-checks claim visibility). No service role.
 * Never returns prices, totals, or customer contact details.
 */
export async function loadClaimLinkMeta(rows: { id: string; order_id: string | null; customer_id: string | null; product_id: string | null }[]): Promise<{
  orders: Map<string, string>;
  customers: Map<string, string>;
  products: Map<string, string>;
}> {
  const orders = new Map<string, string>();
  const customers = new Map<string, string>();
  const products = new Map<string, string>();
  if (!rows.length) return { orders, customers, products };

  const supabase = await createClient();
  const { data, error } = await supabase.rpc('claim_link_labels', { p_claim_ids: rows.map((r) => r.id) });
  if (error) throw new Error(error.message);

  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const label of (data ?? []) as { claim_id: string; doc_number: string | null; customer_label: string | null; product_name: string | null }[]) {
    const row = byId.get(label.claim_id);
    if (!row) continue;
    if (row.order_id && label.doc_number) orders.set(row.order_id, label.doc_number);
    if (row.customer_id && label.customer_label) customers.set(row.customer_id, label.customer_label);
    if (row.product_id && label.product_name) products.set(row.product_id, label.product_name);
  }

  return assertPriceFree({ orders, customers, products }, 'loadClaimLinkMeta');
}
