'use server';

import { z } from 'zod';
import { canManageTeam } from '@/lib/auth/permissions';
import { authorize } from '@/lib/auth/session';
import { getCardScanSummary, listCardScans } from '@/lib/staff-card-scans';
import type { CardScanRow, CardScanSummary } from '@/lib/staff-card-scans-shared';
import type { ActionResult } from '@/lib/utils';

const querySchema = z.strictObject({
  onlyRevoked: z.boolean().default(false),
  limit: z.number().int().min(1).max(300).default(120),
});

/**
 * Role-scoped ID card scan logs and summary for Owner (/admin/employees) and Team Managers (/team).
 * Authorization and team scoping are enforced both here and inside Postgres RPCs.
 */
export async function loadCardScansAction(
  input?: unknown,
): Promise<ActionResult<{ scans: CardScanRow[]; summary: CardScanSummary | null }>> {
  const auth = await authorize(['super_admin', 'manager']);
  if (!auth.ok) return auth;
  if (auth.profile.role === 'manager' && !canManageTeam(auth.profile)) {
    return { ok: false, error: 'Your account cannot manage a team.' };
  }

  const parsed = querySchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: 'Unable to process this request. Please try again.' };

  const [{ scans, error }, summary] = await Promise.all([
    listCardScans({ limit: parsed.data.limit, onlyRevoked: parsed.data.onlyRevoked }),
    getCardScanSummary(),
  ]);
  if (error) return { ok: false, error };
  return { ok: true, data: { scans, summary } };
}
