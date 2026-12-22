import 'server-only';
import { after } from 'next/server';
import { headers } from 'next/headers';
import { createClient as createTokenClient } from '@supabase/supabase-js';
import { SUPABASE_ANON_KEY, SUPABASE_URL } from '@/lib/env';
import { createClient } from '@/lib/supabase/server';

/** Migration 059 not pasted yet: nothing to count into. */
const MISSING = new Set(['PGRST202', '42883', '42P01']);

/**
 * One more view of this product today (059): an anonymous daily count, with no person or firm. Sent after the response has
 * gone, so it never delays a page or breaks one. A Server Action redraws its page: that is not another view.
 */
export async function recordProductView(productId: string): Promise<void> {
  try {
    if ((await headers()).has('next-action')) return;
    // Cookies cannot be read inside after() during a page render, so the caller's token is taken now.
    const { data } = await (await createClient()).auth.getSession();
    const token = data.session?.access_token;
    if (!token) return;
    after(async () => {
      const client = createTokenClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
        global: { headers: { Authorization: `Bearer ${token}` } },
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { error } = await client.rpc('bump_product_view', { p_product_id: productId });
      if (error && !MISSING.has(error.code ?? '')) console.error('[product views]', error.message);
    });
  } catch (e) {
    console.error('[product views]', e);
  }
}
