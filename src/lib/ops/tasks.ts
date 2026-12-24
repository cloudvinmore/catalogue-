import 'server-only';
import type { OpsDuty } from '@/lib/auth/permissions';
import type { ChargeMode, ComplaintDecision, ComplaintStatus, Priority, Recommendation, ServiceMode } from '@/lib/complaints/shared';
import { orderDriverOptions } from '@/lib/ops/driver-order';
import { assertPriceFree } from '@/lib/price-guard';
import { createClient } from '@/lib/supabase/server';

/** One row of ops_list_tasks (046). Price-free by construction: there is no amount of any kind in it. */
export type OpsTask = {
  id: string;
  complaint_id: string;
  duty: OpsDuty;
  kind: string;
  role: 'OWNER' | 'VIEW';
  status: 'OPEN' | 'DONE' | 'CANCELLED';
  created_at: string;
  done_at: string | null;
  note: string | null;
  done_by_name: string | null;
  token_no: string;
  complaint_status: ComplaintStatus;
  decision: ComplaintDecision | null;
  service_mode: ServiceMode | null;
  charge_mode: ChargeMode | null;
  driver_name: string | null;
  vehicle_no: string | null;
  description: string | null;
  item: string | null;
  firm: string;
  dealer_code: string | null;
  contact_name: string | null;
  contact_mobile: string | null;
  city: string | null;
  address: string | null;
  priority: Priority;
  /** When the warehouse received the return (054; null before it arrives, or before 054 is applied). */
  received_at?: string | null;
  /** Accounts jobs only: the credit note number recorded (054). A number, never an amount. */
  credit_note_ref?: string | null;
  /** All five below arrive with 063; before it they are missing, and each screen does without. */
  registered_at?: string | null;
  decided_at?: string | null;
  approved_by_name?: string | null;
  /** The teams that still have work on this ticket. Names of work only, nothing about it. */
  open_with?: { duty: OpsDuty; kind: string }[] | null;
  /** Dispatch only: Service people who publish a phone number on their own ID card. */
  service_contacts?: { name: string; phone: string }[] | null;
  /** Accounts only (065): what the check recommended, and the approver's number when they publish it on their own ID card. */
  recommendation?: Recommendation | null;
  approver_phone?: string | null;
};

/** Open tasks of the duties this person holds, high priority first. Row visibility is decided in Postgres. */
export async function listOpsTasks(duty?: OpsDuty): Promise<OpsTask[]> {
  const { data, error } = await (await createClient()).rpc('ops_list_tasks', { p_duty: duty ?? null, p_id: null });
  if (error) throw new Error(`The jobs could not be loaded: ${error.message}`);
  return assertPriceFree((data ?? []) as OpsTask[], 'ops tasks');
}

/** One task, open or finished; null when it does not exist or is not this person's. */
export async function getOpsTask(id: string): Promise<OpsTask | null> {
  const { data, error } = await (await createClient()).rpc('ops_list_tasks', { p_duty: null, p_id: id });
  if (error) throw new Error(`The job could not be loaded: ${error.message}`);
  return assertPriceFree(((data ?? []) as OpsTask[])[0] ?? null, 'ops task');
}

/**
 * Finished tasks of this person's duties since `sinceIso`, newest first, at most `limit` (25). Read-only, RLS decides rows.
 * Only `id` is selected from `complaint_tasks` (never `details` or `*`); each row's text then comes from `getOpsTask`, in
 * batches of 8 so the Completed tab does not open dozens of RPCs at once. An unreadable table gives `ok: false`, not a throw.
 */
export async function listDoneOpsTasks(sinceIso: string, duty?: OpsDuty, limit = 25): Promise<{ ok: boolean; tasks: OpsTask[] }> {
  let q = (await createClient()).from('complaint_tasks').select('id').eq('status', 'DONE').gte('done_at', sinceIso);
  if (duty) q = q.eq('duty', duty);
  const { data, error } = await q.order('done_at', { ascending: false }).limit(limit);
  if (error) {
    console.error('[ops] finished jobs', error.message);
    return { ok: false, tasks: [] };
  }
  const ids = ((data ?? []) as { id: string }[]).map((r) => r.id);
  const tasks: OpsTask[] = [];
  try {
    for (let i = 0; i < ids.length; i += 8) {
      const batch = await Promise.all(ids.slice(i, i + 8).map((id) => getOpsTask(id)));
      for (const t of batch) if (t) tasks.push(t);
    }
  } catch (e) {
    console.error('[ops] finished jobs', e);
    return { ok: false, tasks };
  }
  return { ok: true, tasks };
}

/** A Team member dispatch can assign: someone who can confirm the pickup. `driver` = listed under "Drivers"; see `orderDriverOptions`. */
export type DriverOption = { id: string; name: string; driver?: boolean };

export async function listDrivers(): Promise<DriverOption[]> {
  const db = await createClient();
  const { data, error } = await db.rpc('ops_list_drivers');
  if (error) throw new Error(`The drivers could not be loaded: ${error.message}`);
  const options = (data ?? []) as DriverOption[];
  if (!options.length) return options;
  // Directory columns, on the dispatcher's own session.
  const posts = await db.from('profiles').select('id, department').in('id', options.map((o) => o.id));
  if (posts.error) throw new Error(`The drivers could not be loaded: ${posts.error.message}`);
  return orderDriverOptions(options, posts.data);
}
