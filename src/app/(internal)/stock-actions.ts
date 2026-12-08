'use server';

import { revalidatePath } from 'next/cache';
import { canAnswerStockChecks, canRequestStockCheck } from '@/lib/auth/permissions';
import { authorize } from '@/lib/auth/session';
import { getActiveCustomer } from '@/lib/customer-session';
import { rateLimit } from '@/lib/rate-limit';
import { StockCheckError, requestStockCheck, respondStockCheck } from '@/lib/stock-checks';
import { requestStockSchema, respondStockSchema, type StockCheck } from '@/lib/stock-checks-shared';
import { INTERNAL_ROLES } from '@/lib/types';
import type { ActionResult } from '@/lib/utils';

const failed = (e: unknown) => {
  if (e instanceof StockCheckError) return { ok: false as const, error: e.message };
  console.error('[stock-checks]', e);
  return { ok: false as const, error: 'Something went wrong. Try again.' };
};

/**
 * "Send Stock Ping". The customer name Warehouse sees is read from the active visit on the server, never taken from the
 * browser, and is a name only.
 */
export async function sendStockPing(input: unknown): Promise<ActionResult<StockCheck>> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  if (!canRequestStockCheck(auth.profile)) return { ok: false, error: 'Your account is not allowed to do this.' };
  const parsed = requestStockSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the quantity and note.' };
  if (!rateLimit(`stock-ping:${auth.profile.id}`, 20, 60_000).ok) return { ok: false, error: 'Too many pings. Wait a moment.' };
  try {
    const customer = await getActiveCustomer();
    const customerLabel = customer ? customer.business_name || customer.full_name : null;
    return { ok: true, data: await requestStockCheck({ ...parsed.data, customerLabel }) };
  } catch (e) {
    return failed(e);
  }
}

export async function answerStockPing(input: unknown): Promise<ActionResult<StockCheck>> {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return auth;
  if (!canAnswerStockChecks(auth.profile)) return { ok: false, error: 'Only Warehouse and the owner can answer stock pings.' };
  const parsed = respondStockSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Check the quantity and note.' };
  try {
    const data = await respondStockCheck(parsed.data);
    revalidatePath('/', 'layout'); // the waiting count on the dock, Pending and Home
    return { ok: true, data };
  } catch (e) {
    return failed(e);
  }
}
