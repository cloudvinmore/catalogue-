import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { createAdminClient } from '@/lib/supabase/admin';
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
 * Powered by the price-free `list_claimable_orders` SECURITY DEFINER RPC so staff
 * with `log_claims` (including warehouse) never receive pricing, tax, or customer PII tables.
 */
export async function listClaimableOrders(opts: {
  customerId?: string | null;
  q?: string | null;
  sku?: string | null;
} = {}): Promise<ClaimableOrder[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc('list_claimable_orders', {
    p_customer_id: opts.customerId ?? null,
    p_search: opts.q?.trim() ? opts.q.trim().slice(0, 60) : null,
    p_sku: opts.sku?.trim() ? opts.sku.trim().toUpperCase().slice(0, 50) : null,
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
 * Resolves display-only labels (PI number, customer label, product name) for claims
 * already loaded via RLS on `/claims`. Never returns prices, totals, or customer contact details.
 */
export async function loadClaimLinkMeta(rows: { order_id: string | null; customer_id: string | null; product_id: string | null }[]): Promise<{
  orders: Map<string, string>;
  customers: Map<string, string>;
  products: Map<string, string>;
}> {
  const orderIds = [...new Set(rows.map((r) => r.order_id).filter((x): x is string => Boolean(x)))];
  const customerIds = [...new Set(rows.map((r) => r.customer_id).filter((x): x is string => Boolean(x)))];
  const productIds = [...new Set(rows.map((r) => r.product_id).filter((x): x is string => Boolean(x)))];

  if (!orderIds.length && !customerIds.length && !productIds.length) {
    return { orders: new Map(), customers: new Map(), products: new Map() };
  }

  const admin = createAdminClient();
  const [{ data: ordRows }, { data: custRows }, { data: prodRows }] = await Promise.all([
    orderIds.length ? admin.from('orders_quotes').select('id, doc_number').in('id', orderIds) : Promise.resolve({ data: [] }),
    customerIds.length ? admin.from('customers').select('id, full_name, business_name').in('id', customerIds) : Promise.resolve({ data: [] }),
    productIds.length ? admin.from('products').select('id, name').in('id', productIds) : Promise.resolve({ data: [] }),
  ]);

  const orders = new Map<string, string>();
  for (const o of ordRows ?? []) {
    if (o.doc_number) orders.set(o.id as string, o.doc_number as string);
  }
  const customers = new Map<string, string>();
  for (const c of custRows ?? []) {
    customers.set(c.id as string, (c.business_name as string | null) || (c.full_name as string));
  }
  const products = new Map<string, string>();
  for (const p of prodRows ?? []) {
    products.set(p.id as string, p.name as string);
  }

  return assertPriceFree({ orders, customers, products }, 'loadClaimLinkMeta');
}
