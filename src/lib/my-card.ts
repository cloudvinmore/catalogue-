import 'server-only';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { sharesOwnCard } from '@/lib/auth/permissions';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import type { createClient } from '@/lib/supabase/server';
import type { SessionProfile } from '@/lib/types';

/**
 * The signed-in person's own public card link (`<base>/id/<token>`), or null for anyone who does not hand one out
 * (`sharesOwnCard`). The token is a private column (034): read ONLY through my_profile(), with the person's own session.
 */
export async function readMyCardUrl(supabase: Awaited<ReturnType<typeof createClient>>, profile: SessionProfile): Promise<string | null> {
  if (!sharesOwnCard(profile)) return null;
  const { data } = await supabase.rpc('my_profile').select('id, id_card_token').eq('id', profile.id).maybeSingle();
  const token = (data as { id_card_token?: string | null } | null)?.id_card_token ?? '';
  return CARD_TOKEN_RE.test(token) ? `${getQrBaseUrl()}/id/${token}` : null;
}

/** First word of the name, for "Save my contact" copy. */
export const firstNameOf = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? '';
