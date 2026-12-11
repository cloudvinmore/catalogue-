import 'server-only';
import { cache } from 'react';
import { createClient } from '@/lib/supabase/server';
import type { DealerOverview, DealerRecord } from './shared';

export type DealerRequests = {
  /** Registrations waiting for a decision. */
  approvals: DealerRecord[];
  /** Firms asking for more team logins. */
  seats: DealerRecord[];
  salespeople: DealerOverview['salespeople'];
};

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
  return {
    approvals: dealers.filter((d) => d.status === 'PENDING'),
    seats: dealers.filter((d) => d.seats_requested != null && d.status !== 'REVOKED'),
    salespeople,
  };
});
