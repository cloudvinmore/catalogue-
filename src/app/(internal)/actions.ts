'use server';

import { cookies } from 'next/headers';
import { isHttpsRequest } from '@/lib/customer-session';
import { revalidatePath } from 'next/cache';
import { authorizePermission } from '@/lib/auth/session';
import { canAccess } from '@/lib/auth/permissions';
import { PRICE_MODE_COOKIE, type PriceMode } from '@/lib/catalogue-shared';
import { getViewer } from '@/lib/catalogue';
import { logPriceAudit } from '@/lib/price-audit';
import type { ActionResult } from '@/lib/utils';

/** Presentation toggle for people with view_mrp: MRP only (customer-safe) or DP + MRP (dealer view, needs view_dp). */
export async function setPriceMode(mode: PriceMode): Promise<ActionResult> {
  const auth = await authorizePermission('view_mrp');
  if (!auth.ok) return auth;
  if (mode !== 'mrp' && mode !== 'dealer') return { ok: false, error: 'Unknown price view.' };
  if (mode === 'dealer' && !canAccess(auth.profile, 'view_dp')) return { ok: false, error: 'Dealer price is not available for your account.' };
  const viewer = await getViewer();
  if (viewer?.priceLocked && mode === 'dealer') return { ok: false, error: 'Dealer price is not shown to retail buyers and architects.' };

  (await cookies()).set(PRICE_MODE_COOKIE, mode, {
    httpOnly: true,
    sameSite: 'lax',
    secure: await isHttpsRequest(),
    path: '/',
    maxAge: 12 * 60 * 60, // one working day; defaults back to MRP only
  });
  if (mode === 'dealer') await logPriceAudit(auth.profile, 'SWITCH_B2B_MODE', { customer: viewer?.customer ?? null });
  revalidatePath('/', 'layout');
  return { ok: true };
}
