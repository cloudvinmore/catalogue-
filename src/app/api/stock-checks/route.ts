import { canAnswerStockChecks, canRequestStockCheck } from '@/lib/auth/permissions';
import { authorize } from '@/lib/auth/session';
import { UUID_RE, json } from '@/lib/api-utils';
import { StockCheckError, listStockChecks } from '@/lib/stock-checks';
import { INTERNAL_ROLES } from '@/lib/types';

export const dynamic = 'force-dynamic';

/**
 * The caller's stock pings of the last 48 hours (scoped by list_stock_checks; price-free; never cached).
 * `?productId=` narrows to the caller's OWN pings for one product, for the strip on the product page.
 */
export async function GET(req: Request) {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.error.includes('session') ? 401 : 403);
  if (!canRequestStockCheck(auth.profile) && !canAnswerStockChecks(auth.profile) && auth.profile.role !== 'manager') {
    return json({ ok: false, error: 'Stock pings are not part of your account.' }, 403);
  }
  const productId = new URL(req.url).searchParams.get('productId');
  if (productId !== null && !UUID_RE.test(productId)) return json({ ok: false, error: 'Unknown product.' }, 400);
  try {
    const all = await listStockChecks();
    return json({ ok: true, checks: productId ? all.filter((c) => c.mine && c.productId === productId) : all });
  } catch (e) {
    if (e instanceof StockCheckError) return json({ ok: false, error: e.message }, e.status);
    console.error('[stock-checks]', e);
    return json({ ok: false, error: 'Something went wrong. Try again.' }, 500);
  }
}
