'use server';

import { getBrandView } from '@/lib/catalogue';
import { authorizePermission } from '@/lib/auth/session';
import { getShowcase } from '@/lib/kiosk';
import type { ShowcasePayload } from '@/lib/kiosk-shared';

/**
 * The idle showcase's products. Called from whatever screen went quiet (a Server Action posts to the page it came from, so Present
 * mode lets it through on the catalogue and product pages). The client sends NOTHING: the catalogue is read here from the session
 * (Present mode's locked pool, else the visit's or remembered brand), so a screen cannot ask to see another brand. Price-free for
 * every role.
 */
export async function loadShowcase(): Promise<{ ok: true; data: ShowcasePayload } | { ok: false; error: string }> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  try {
    return { ok: true, data: await getShowcase(await getBrandView()) };
  } catch (e) {
    console.error('[showcase]', e instanceof Error ? e.message : e);
    return { ok: false, error: 'The showcase could not load.' };
  }
}
