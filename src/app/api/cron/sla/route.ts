import { createHash, timingSafeEqual } from 'node:crypto';
import { json } from '@/lib/api-utils';
import { sweepEscalations } from '@/lib/ops/sla';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const digest = (value: string) => createHash('sha256').update(value).digest();

/**
 * The daily backstop of the return SLA sweep (vercel.json). Public in middleware because a scheduler has no session: the
 * bearer secret is the whole check, and without CRON_SECRET the route answers nobody.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return json({ error: 'Unauthorized' }, 401);
  const given = request.headers.get('authorization') ?? '';
  // Hashed first, so the comparison takes the same time whatever length was sent.
  if (!timingSafeEqual(digest(given), digest(`Bearer ${secret}`))) return json({ error: 'Unauthorized' }, 401);

  const result = await sweepEscalations();
  if (!result.ok) return json({ error: 'Sweep failed' }, 500);
  return json({ escalated: result.escalated });
}
