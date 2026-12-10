import 'server-only';
import { cookies } from 'next/headers';
import { isHttpsRequest } from '@/lib/customer-session';

/*
 * A typed customer search can hold a mobile number or GSTIN, which must never be in a URL (it would stay in a shared tablet's
 * history). The term travels in a POST body and is kept briefly in an HttpOnly cookie; the URL only says that a search is on
 * (`?s=1`). The value names the person who typed it, so it is never shown to the next login on the same device.
 */
type Box = 'customers' | 'orders';

const MAX_AGE_S = 15 * 60;
const cookieName = (box: Box) => `indfurn_search_${box}`;

/** Server actions only. An empty term forgets the search. */
export async function saveSearch(box: Box, userId: string, term: string): Promise<void> {
  (await cookies()).set(cookieName(box), term ? `${userId}:${term}` : '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttpsRequest(),
    path: `/${box}`,
    maxAge: term ? MAX_AGE_S : 0,
  });
}

export async function readSearch(box: Box, userId: string): Promise<string | undefined> {
  const raw = (await cookies()).get(cookieName(box))?.value;
  return raw?.startsWith(`${userId}:`) ? raw.slice(userId.length + 1) || undefined : undefined;
}
