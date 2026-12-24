import 'server-only';
import { cache } from 'react';
import type { ComplaintDecision } from '@/lib/complaints/shared';
import { assertPriceFree } from '@/lib/price-guard';
import { createClient } from '@/lib/supabase/server';

/** One row of ops_my_assigned_pickups (050): where to go, whom to call, what to load. No amount of any kind, no pickup code. */
export type AssignedPickup = {
  task_id: string;
  complaint_id: string;
  token_no: string;
  firm_name: string;
  city: string | null;
  address: string | null;
  dealer_phone: string | null;
  item_label: string | null;
  vehicle_no: string | null;
  assigned_at: string | null;
  /** Both arrive with 065; before it they are missing and the card does without. */
  decision?: ComplaintDecision | null;
  contact_name?: string | null;
};

/**
 * Open pickups assigned to the signed-in person. Null when the list could not be read: the scanner below it must still
 * open, and a failed read must not say "nothing assigned".
 */
export const listMyAssignedPickups = cache(async (): Promise<AssignedPickup[] | null> => {
  const { data, error } = await (await createClient()).rpc('ops_my_assigned_pickups');
  if (error) {
    console.error('[ops] assigned pickups', error.message);
    return null;
  }
  return assertPriceFree((data ?? []) as AssignedPickup[], 'assigned pickups');
});
