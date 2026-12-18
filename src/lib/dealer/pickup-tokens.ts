import 'server-only';
import { createClient } from '@/lib/supabase/server';

/**
 * The return-pickup codes waiting on this dealer login, by complaint id. `pickup_token` is not a selectable column (050):
 * my_dealer_pickup_tokens() gives the code only to the dealer it was issued to.
 */
export async function dealerPickupTokens(): Promise<Map<string, string>> {
  const { data, error } = await (await createClient()).rpc('my_dealer_pickup_tokens');
  if (error) {
    console.error('[dealer] pickup codes', error.message);
    return new Map();
  }
  return new Map(Object.entries((data ?? {}) as Record<string, string>));
}
