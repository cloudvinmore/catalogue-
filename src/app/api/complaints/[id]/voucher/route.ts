import { NextResponse } from 'next/server';
import { z } from 'zod';
import { UUID_RE, json } from '@/lib/api-utils';
import { canPrintVoucher } from '@/lib/auth/permissions';
import { authorize } from '@/lib/auth/session';
import { buildVoucherPdf, type VoucherData } from '@/lib/pdf/voucher-pdf';
import { assertPriceFree } from '@/lib/price-guard';
import { clientIp, rateLimit } from '@/lib/rate-limit';
import { createClient } from '@/lib/supabase/server';
import { INTERNAL_ROLES } from '@/lib/types';
import { authErrorStatus } from '@/lib/auth/messages';

export const runtime = 'nodejs';

const Query = z.object({
  qty: z.coerce.number().int().min(1).max(999).optional(),
  size: z.enum(['a5', 'a4']).default('a5'),
});

const REFUSED = 'You cannot print the handover voucher for this ticket.';

/**
 * The handover voucher PDF (047). Dispatch, service and complaint approvers only: checked here against the caller's switches,
 * and again in Postgres by get_complaint_voucher_data, which also wants a dispatch or service task on this ticket.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await authorize(INTERNAL_ROLES);
  if (!auth.ok) return json({ ok: false, error: auth.error }, authErrorStatus(auth.error));
  if (!canPrintVoucher(auth.profile)) return json({ ok: false, error: REFUSED }, 403);
  if (!rateLimit(`voucher:${auth.profile.id}:${clientIp(req.headers)}`, 30, 60_000).ok) return json({ ok: false, error: 'Too many requests. Wait a moment.' }, 429);

  const { id } = await params;
  if (!UUID_RE.test(id)) return json({ ok: false, error: 'Ticket not found.' }, 404);
  const query = Query.safeParse(Object.fromEntries(new URL(req.url).searchParams));
  if (!query.success) return json({ ok: false, error: 'Enter a quantity from 1 to 999.' }, 400);

  const { data, error } = await (await createClient()).rpc('get_complaint_voucher_data', { p_complaint_id: id });
  if (error) {
    if (error.code === '42501') return json({ ok: false, error: REFUSED }, 403);
    console.error('[voucher]', error.message);
    return json({ ok: false, error: 'Unable to create the voucher. Please try again.' }, 500);
  }
  if (!data) return json({ ok: false, error: 'This ticket has nothing to hand over.' }, 404);

  const { bytes, filename } = buildVoucherPdf(assertPriceFree(data as VoucherData, 'handover voucher'), query.data);
  return new NextResponse(Buffer.from(bytes), {
    headers: {
      'Content-Type': 'application/pdf',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'private, no-store',
    },
  });
}
