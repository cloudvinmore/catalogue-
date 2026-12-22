import { failure, guardSalesRoute, json } from '@/lib/api-utils';
import { getViewer } from '@/lib/catalogue';
import { addItemToDraft } from '@/lib/orders';
import { addItemSchema } from '@/lib/validation/order';
import { lostVisitMessage } from '@/lib/visit-lock';
import { SIGNED_OUT_ERROR } from '@/lib/auth/messages';

/**
 * Add (or update) one product colour in the ACTIVE customer's open draft.
 * The body carries a product, a colour, a quantity and a discount, nothing else: the unit price, tier, GST and totals are
 * derived on the server from the database and the customer's segment. Extra keys (even a forged price) are dropped.
 */
export async function POST(req: Request) {
  // The permission check, the viewer (session + active customer) and the body read start together; getViewer shares the cached
  // session read with the guard, so this is one round trip instead of two. The guard's answer still comes first.
  const [g, viewer, body] = await Promise.all([guardSalesRoute(req, { bucket: 'order-items', limit: 120 }), getViewer(), req.json().catch(() => null)]);
  if (!g.ok) return g.res;
  const parsed = addItemSchema.safeParse(body);
  if (!parsed.success) return json({ ok: false, error: 'Check the quantity and discount.' }, 400);
  if (!viewer) return json({ ok: false, error: SIGNED_OUT_ERROR }, 401);
  if (viewer.present) return json({ ok: false, error: 'Stop presenting before adding to a quote.' }, 403);
  // This device's visit was handed over or taken meanwhile: name who has the customer (the database refuses the write either way).
  if (!viewer.customer) {
    const lost = await lostVisitMessage();
    if (lost) return json({ ok: false, error: lost }, 409);
  }
  try {
    // The response carries no prices: a dealer price must never travel back to a screen the customer may be watching.
    const r = await addItemToDraft(viewer, parsed.data);
    return json({ ok: true, orderId: r.orderId, itemCount: r.itemCount, updated: r.updated });
  } catch (e) {
    return failure(e);
  }
}
