import { NextResponse } from 'next/server';
import { guardSalesRoute, json, UUID_RE } from '@/lib/api-utils';
import { getOrderSettings, loadOrder } from '@/lib/orders';
import { nextSteps } from '@/lib/orders-shared';
import { buildOrderPdf } from '@/lib/pdf/order-pdf';

/** Quotation or locked-PI PDF. Sales and owner only (warehouse 403, signed-out 401). Drafts have no document number, so no PDF. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const g = await guardSalesRoute(req, { bucket: 'doc-pdf', limit: 60, needsJson: false });
  if (!g.ok) return g.res;
  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'Document not found.' }, 404);

  const order = await loadOrder(id);
  if (!order) return json({ ok: false, error: 'Document not found.' }, 404);
  if (!nextSteps(order.status).hasPdf || !order.docNumber) return json({ ok: false, error: 'Create the quotation or lock the PI first.' }, 409);

  const { bytes, filename } = await buildOrderPdf(order, await getOrderSettings());
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      // ?inline=1 opens it in the browser's PDF viewer (preview); the default is a download.
      'Content-Disposition': `${new URL(req.url).searchParams.get('inline') === '1' ? 'inline' : 'attachment'}; filename="${filename}"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, no-store',
    },
  });
}
