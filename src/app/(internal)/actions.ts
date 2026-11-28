'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { authorize } from '@/lib/auth/session';
import { PRICE_MODE_COOKIE, type PriceMode } from '@/lib/catalogue-shared';
import type { ActionResult } from '@/lib/utils';

/** Sales/admin presentation toggle: MRP only (customer-safe) or DP + MRP (dealer view). */
export async function setPriceMode(mode: PriceMode): Promise<ActionResult> {
  const auth = await authorize(['super_admin', 'sales_staff']);
  if (!auth.ok) return auth;
  if (mode !== 'mrp' && mode !== 'dealer') return { ok: false, error: 'Unknown price view.' };

  (await cookies()).set(PRICE_MODE_COOKIE, mode, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 12 * 60 * 60, // one working day; defaults back to MRP only
  });
  revalidatePath('/', 'layout');
  return { ok: true };
}
