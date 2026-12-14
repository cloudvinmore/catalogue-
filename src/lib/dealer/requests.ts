import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import type { DealerOverview, DealerRecord, DealerStaff, OwnPendingDealer } from './shared';

/** A team login waiting for INDFURN, with the firm it belongs to. */
export type PendingDealerStaff = { firm: DealerRecord; member: DealerStaff };

export type DealerRequests = {
  /** Registrations waiting for a decision. */
  approvals: DealerRecord[];
  /** Firms asking for more team logins. */
  seats: DealerRecord[];
  /** Team logins registered and waiting to be approved (038). */
  staff: PendingDealerStaff[];
  salespeople: DealerOverview['salespeople'];
};

/** Only a trading firm's team can be approved; a suspended firm's wait until it is resumed. */
export const pendingStaff = (dealers: DealerRecord[]): PendingDealerStaff[] =>
  dealers
    .filter((d) => d.status === 'ACTIVE')
    .flatMap((firm) => (firm.staff ?? []).filter((s) => s.approval_status === 'PENDING' && s.is_active).map((member) => ({ firm, member })));

export function waitingOnIndfurn(dealers: DealerRecord[]): Pick<DealerRequests, 'approvals' | 'seats' | 'staff'> {
  return {
    approvals: dealers.filter((d) => d.status === 'PENDING'),
    seats: dealers.filter((d) => d.seats_requested != null && d.status !== 'REVOKED'),
    staff: pendingStaff(dealers),
  };
}

/** A salesperson's own waiting registrations (043), with their session. Null when it could not be read. */
export async function ownPendingDealers(): Promise<OwnPendingDealer[] | null> {
  const { data, error } = await (await createClient()).rpc('sales_list_my_pending_dealers');
  if (error) {
    console.error('[dealers] own requests', error.message);
    return null;
  }
  return data as OwnPendingDealer[];
}

/**
 * What dealers are waiting on INDFURN for, read through admin_list_dealers() with the person's own session (it refuses anyone who
 * cannot approve). Null when it could not be read. Cached per request: the badge, Home and /pending ask once between them.
 */
export const dealerRequests = cache(async (): Promise<DealerRequests | null> => {
  const { data, error } = await (await createClient()).rpc('admin_list_dealers');
  if (error) {
    console.error('[dealers] requests', error.message);
    return null;
  }
  const { dealers, salespeople } = data as DealerOverview;
  return { ...waitingOnIndfurn(dealers), salespeople };
});
