import 'server-only';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { createClient } from '@/lib/supabase/server';

/**
 * The company's desk number, for "Call the office" on a driver's screen. Company settings are the owner's alone, so it comes from the one
 * place the number is already public: this person's own ID card (`get_public_staff_card`, with the token `my_profile()` gives them).
 * Null when no office number is set.
 */
export async function officePhone(profileId: string): Promise<string | null> {
  const supabase = await createClient();
  const { data } = await supabase.rpc('my_profile').select('id, id_card_token').eq('id', profileId).maybeSingle();
  const token = (data as { id_card_token?: string | null } | null)?.id_card_token ?? '';
  if (!CARD_TOKEN_RE.test(token)) return null;
  const card = await supabase.rpc('get_public_staff_card', { p_token: token });
  if (card.error) return null;
  return (card.data as { desk_phone?: string | null }[] | null)?.[0]?.desk_phone?.trim() || null;
}
