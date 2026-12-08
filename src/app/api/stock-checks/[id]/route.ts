import { authorize } from '@/lib/auth/session';
import { UUID_RE, json } from '@/lib/api-utils';
import { StockCheckError, getStockCheck } from '@/lib/stock-checks';
import { INTERNAL_ROLES } from '@/lib/types';

export const dynamic = 'force-dynamic';

/** One ping, polled while it waits. get_stock_check answers only for a ping this person may see; price-free. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return json({ ok: false, error: auth.error }, auth.error.includes('session') ? 401 : 403);
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'Stock ping not found.' }, 404);
  try {
    return json({ ok: true, check: await getStockCheck(id) });
  } catch (e) {
    if (e instanceof StockCheckError) return json({ ok: false, error: e.message }, e.status);
    console.error('[stock-checks]', e);
    return json({ ok: false, error: 'Something went wrong. Try again.' }, 500);
  }
}
