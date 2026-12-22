import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

const PAGE = 1000;

/**
 * Which products are quoted most, as a rank only: 0 = most quoted, equal counts share a rank. A product on no quotation is
 * not in the map. Used to order "Needs angles" on /admin/products, which media-only people open too; row rules give them no
 * order lines, so this reads with the service role. It selects the product id of each line on a quotation or draft that is
 * not cancelled and nothing else: no price, quantity, customer or document leaves the database, and no count leaves this file.
 * The caller must already have checked media rights. A failed read ranks nothing, so the list still shows.
 */
export async function quoteRanks(): Promise<Map<string, number>> {
  try {
    const admin = createAdminClient();
    const hits = new Map<string, number>();
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await admin
        .from('order_items')
        .select('product_id, orders_quotes!inner()')
        .neq('orders_quotes.status', 'CANCELLED')
        .not('product_id', 'is', null)
        .order('id')
        .range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      for (const line of (data ?? []) as unknown as { product_id: string }[]) hits.set(line.product_id, (hits.get(line.product_id) ?? 0) + 1);
      if ((data?.length ?? 0) < PAGE) break;
    }
    const levels = [...new Set(hits.values())].sort((a, b) => b - a);
    return new Map([...hits].map(([id, count]) => [id, levels.indexOf(count)]));
  } catch (error) {
    console.warn('Quote ranking unavailable:', error instanceof Error ? error.message : error);
    return new Map();
  }
}
