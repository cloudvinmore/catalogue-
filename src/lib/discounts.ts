import 'server-only';
import { createClient } from '@/lib/supabase/server';
import { parseDiscountCaps, type DiscountCaps } from '@/lib/discounts-shared';

/** The discount limits (`app_settings.discount_caps`, owner only to change). Applied to every line write in src/lib/orders.ts. */
export async function getDiscountCaps(): Promise<DiscountCaps> {
  const supabase = await createClient();
  const { data } = await supabase.from('app_settings').select('value').eq('key', 'discount_caps').maybeSingle();
  return parseDiscountCaps(data?.value);
}
