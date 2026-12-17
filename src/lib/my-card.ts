import 'server-only';
import { CARD_TOKEN_RE } from '@/lib/auth/employee';
import { sharesOwnCard } from '@/lib/auth/permissions';
import { entityOf, type Entity } from '@/lib/entities';
import { getQrBaseUrl } from '@/lib/qr/base-url';
import type { createClient } from '@/lib/supabase/server';
import type { SessionProfile } from '@/lib/types';

/**
 * The signed-in person's own public card link (`<base>/id/<token>`) and the company whose emblem its QR carries, or null for anyone who does not hand one out
 * (`sharesOwnCard`). The token is a private column (034): read ONLY through my_profile(), with the person's own session.
 */
export async function readMyCard(supabase: Awaited<ReturnType<typeof createClient>>, profile: SessionProfile): Promise<{ url: string; organisation: Entity['value'] } | null> {
  if (!sharesOwnCard(profile)) return null;
  const { data } = await supabase.rpc('my_profile').select('id, id_card_token, organisation, employee_code').eq('id', profile.id).maybeSingle();
  const row = data as { id_card_token?: string | null; organisation?: string | null; employee_code?: string | null } | null;
  const token = row?.id_card_token ?? '';
  return row && CARD_TOKEN_RE.test(token) ? { url: `${getQrBaseUrl()}/id/${token}`, organisation: entityOf(row).value } : null;
}

/** First word of the name, for "Save my contact" copy. */
export const firstNameOf = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? '';
