import 'server-only';
import { canInviteDealers } from '@/lib/auth/permissions';
import { createAdminClient } from '@/lib/supabase/admin';
import type { DealerStatus } from './shared';

/** Where one customer stands with the dealer portal. A revoked firm counts as none: they may be invited again. */
export type CustomerDealerState =
  | { kind: 'none' }
  | { kind: 'invited'; expiresAt: string }
  | { kind: 'linked'; code: string; status: Exclude<DealerStatus, 'REVOKED'> };

/**
 * For `/customers/[id]` and the invite action. `dealer_orgs` and `dealer_invites` are closed to staff sessions (030), so
 * this is a service-role read of three values: Partner ID, firm status and a live invite's expiry. Never add a price,
 * a hash or another firm's row. `customerId` must be one the caller has already read with their own session.
 * A failed read answers "none": the invite button stays usable and `create_dealer_invite` still decides.
 */
export async function getCustomerDealerState(profile: Parameters<typeof canInviteDealers>[0], customerId: string): Promise<CustomerDealerState> {
  if (!canInviteDealers(profile)) return { kind: 'none' };
  try {
    const admin = createAdminClient();
    const [firms, invites] = await Promise.all([
      admin
        .from('dealer_orgs')
        .select('dealer_code, status')
        .eq('customer_id', customerId)
        .not('dealer_code', 'is', null)
        .neq('status', 'REVOKED')
        .order('created_at', { ascending: false })
        .limit(1),
      admin
        .from('dealer_invites')
        .select('expires_at')
        .eq('customer_id', customerId)
        .eq('kind', 'OWNER')
        .is('used_at', null)
        .is('revoked_at', null)
        .lt('failed_attempts', 5)
        .gt('expires_at', new Date().toISOString())
        .order('created_at', { ascending: false })
        .limit(1),
    ]);
    if (firms.error || invites.error) {
      console.error('[dealers] customer link', firms.error?.message ?? invites.error?.message);
      return { kind: 'none' };
    }
    const firm = firms.data[0];
    if (firm) return { kind: 'linked', code: firm.dealer_code as string, status: firm.status as Exclude<DealerStatus, 'REVOKED'> };
    const invite = invites.data[0];
    return invite ? { kind: 'invited', expiresAt: invite.expires_at as string } : { kind: 'none' };
  } catch (e) {
    console.error('[dealers] customer link', e);
    return { kind: 'none' };
  }
}
