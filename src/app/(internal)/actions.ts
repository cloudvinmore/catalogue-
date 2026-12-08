'use server';

import { cookies } from 'next/headers';
import { z } from 'zod';
import { isHttpsRequest } from '@/lib/customer-session';
import { revalidatePath } from 'next/cache';
import { authorizePermission } from '@/lib/auth/session';
import { canAccess } from '@/lib/auth/permissions';
import { PRICE_MODE_COOKIE, type PriceMode } from '@/lib/catalogue-shared';
import { getViewer } from '@/lib/catalogue';
import { logPriceAudit } from '@/lib/price-audit';
import { clearPresentMode, startPresentMode } from '@/lib/present';
import type { PresentPrices } from '@/lib/present-shared';
import type { ActionResult } from '@/lib/utils';

/** Presentation toggle for people with view_mrp: MRP only (customer-safe) or DP + MRP (dealer view, needs view_dp). */
export async function setPriceMode(mode: PriceMode): Promise<ActionResult> {
  const auth = await authorizePermission('view_mrp');
  if (!auth.ok) return auth;
  if (mode !== 'mrp' && mode !== 'dealer') return { ok: false, error: 'Unknown price view.' };
  if (mode === 'dealer' && !canAccess(auth.profile, 'view_dp')) return { ok: false, error: 'Dealer price is not available for your account.' };
  const viewer = await getViewer();
  if (viewer?.priceLocked && mode === 'dealer') {
    return { ok: false, error: viewer.lockReason === 'present' ? 'Stop presenting to switch to dealer price.' : 'Dealer price is not shown to retail buyers and architects.' };
  }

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

/**
 * Present (mirror) mode for a screen turned towards a customer. Starting needs view_mrp; anyone signed in on the tablet may
 * stop it (no PIN). Starting also drops the price view to MRP, so stopping never jumps straight back to dealer price.
 */
export async function setPresentMode(on: boolean, prices: PresentPrices = 'mrp'): Promise<ActionResult> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  const parsed = z.object({ on: z.boolean(), prices: z.enum(['mrp', 'none']) }).safeParse({ on, prices });
  if (!parsed.success) return { ok: false, error: 'Unknown presentation setting.' };
  if (parsed.data.on) {
    if (!canAccess(auth.profile, 'view_mrp')) return { ok: false, error: 'Present mode is not available for your account.' };
    await startPresentMode(parsed.data.prices);
    (await cookies()).set(PRICE_MODE_COOKIE, 'mrp', { httpOnly: true, sameSite: 'lax', secure: await isHttpsRequest(), path: '/', maxAge: 12 * 60 * 60 });
  } else {
    await clearPresentMode();
  }
  revalidatePath('/', 'layout');
  return { ok: true };
}
