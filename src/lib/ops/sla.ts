import 'server-only';
import { after } from 'next/server';
import { ticketLabel } from '@/lib/complaints/shared';
import { notifyUsers } from '@/lib/notifications/push';
import { createAdminClient } from '@/lib/supabase/admin';

/*
 * Return SLA escalation (047), without a queue or a worker. Staff requests sweep at most every ten minutes per server
 * instance, and /api/cron/sla is the daily backstop for a day nobody opens the app. Which return is told about is decided
 * by ops_claim_overdue_escalations, which stamps each one in the same statement that returns it: two sweeps never send twice.
 */
const THROTTLE_MS = 10 * 60_000;
let lastSweep = 0;

type Claimed = {
  items: { complaint_id: string; token_no: string; firm: string }[];
  recipient_ids: string[];
};

export type SweepResult = { ok: true; escalated: number } | { ok: false };

/** Claims the overdue returns and tells the warehouse. Never throws. */
export async function sweepEscalations(): Promise<SweepResult> {
  try {
    const { data, error } = await createAdminClient().rpc('ops_claim_overdue_escalations');
    if (error) {
      console.error('[sla] claim', error.message);
      return { ok: false };
    }
    const { items, recipient_ids } = data as Claimed;
    await Promise.allSettled(
      items.map((item) =>
        notifyUsers({
          profileIds: recipient_ids,
          kind: 'RETURN_SLA_ESCALATED',
          title: `Return overdue · ${ticketLabel(item.token_no)}`,
          body: `${item.firm}. It is past the time allowed for receiving and still needs your confirmation.`,
          href: '/ops/jobs?duty=warehouse',
          entityId: item.complaint_id,
        }),
      ),
    );
    return { ok: true, escalated: items.length };
  } catch (e) {
    console.error('[sla] sweep', e instanceof Error ? e.message : e);
    return { ok: false };
  }
}

/** Call while rendering a staff request. Costs nothing inside the throttle window; otherwise runs after the response is sent. */
export function scheduleSlaSweep(): void {
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || Date.now() - lastSweep < THROTTLE_MS) return;
  lastSweep = Date.now();
  after(async () => {
    await sweepEscalations();
  });
}
