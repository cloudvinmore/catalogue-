import { failure, guardSalesRoute, json, UUID_RE } from '@/lib/api-utils';
import { runOrderOp } from '@/lib/orders';
import { orderOpSchema } from '@/lib/validation/order';

/** One operation per call: edit lines, GST split, notes, quotation, stock check, lock, revision, cancel, offline advance. */
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guardSalesRoute(req, { bucket: 'order-op', limit: 120 });
  if (!g.ok) return g.res;
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'Order not found.' }, 404);
  const parsed = orderOpSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return json({ ok: false, error: 'That request was not valid. Check the numbers and try again.' }, 400);
  try {
    return json({ ok: true, ...(await runOrderOp(id, parsed.data)) });
  } catch (e) {
    return failure(e);
  }
}
