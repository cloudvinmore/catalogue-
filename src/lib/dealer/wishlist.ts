import 'server-only';
import { createClient } from '@/lib/supabase/server';

/*
 * The signed-in login's saved designs (059). Row security returns this login's rows only. One read per page load feeds every
 * heart. Code may reach production before the SQL does: null means "no wishlist yet", and no heart or tile is drawn.
 */
const MISSING = new Set(['PGRST205', '42P01']);

/** Product ids, newest first. */
export async function dealerWishlistIds(): Promise<string[] | null> {
  const supabase = await createClient();
  const { data, error } = await supabase.from('dealer_wishlists').select('product_id').order('created_at', { ascending: false }).limit(200);
  if (error) {
    if (!MISSING.has(error.code ?? '')) console.error('[dealer wishlist]', error.message);
    return null;
  }
  return ((data ?? []) as { product_id: string }[]).map((r) => r.product_id);
}
