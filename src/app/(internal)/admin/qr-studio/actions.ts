'use server';

import { z } from 'zod';
import { authorizePermission } from '@/lib/auth/session';
import { loadTentFacts, type TentFacts } from '@/lib/qr/label-info';
import type { ActionResult } from '@/lib/utils';

const Input = z.object({ productIds: z.array(z.uuid()).min(1, 'Select at least one product.').max(200, 'Print at most 200 tent cards at a time.') });

/** Price-free facts for the tent cards (public views only). Owner or `manage_products`, like the studio itself. */
export async function getTentCardFacts(input: z.input<typeof Input>): Promise<ActionResult<TentFacts[]>> {
  const auth = await authorizePermission('manage_products');
  if (!auth.ok) return { ok: false, error: auth.error };
  const parsed = Input.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  try {
    return { ok: true, data: await loadTentFacts(parsed.data.productIds) };
  } catch (e) {
    console.error('[qr-studio]', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Could not load the product details. Try again.' };
  }
}
