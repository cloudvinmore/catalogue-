'use server';

import { z } from 'zod';
import { authorizeDealer } from '@/lib/auth/session';
import { getDealerContext } from '@/lib/dealer/context';
import { DEALER_TERMS_VERSION } from '@/lib/dealer/shared';
import { createClient } from '@/lib/supabase/server';
import type { ActionResult } from '@/lib/utils';

const Input = z.object({ productId: z.uuid(), on: z.boolean() });

/**
 * Save or unsave one design (059). Silent on purpose: no alert, message or revalidation follows. `dealer_set_wishlist` checks
 * the product is in this login's catalogue and holds the limit.
 */
export async function setDealerWishlist(input: { productId: string; on: boolean }): Promise<ActionResult> {
  const auth = await authorizeDealer();
  if (!auth.ok) return auth;
  const context = await getDealerContext();
  if (!context || context.me.terms_version !== DEALER_TERMS_VERSION) return { ok: false, error: 'Open the app and accept the terms first.' };
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'That product is not valid.' };

  const { error } = await (await createClient()).rpc('dealer_set_wishlist', { p_product_id: parsed.data.productId, p_on: parsed.data.on });
  if (!error) return { ok: true };
  if (error.code === 'P0002') return { ok: false, error: 'This product is no longer in your catalogue.' };
  if (error.code === '54000') return { ok: false, error: 'Your wishlist is full (200 products). Remove one to add another.' };
  console.error('[dealer wishlist]', error.message);
  return { ok: false, error: 'Unable to update your wishlist. Please try again.' };
}
