import 'server-only';
import { cache } from 'react';
import { OPS_DUTIES, type OpsDuty } from '@/lib/auth/permissions';
import { nowWithTeams, type NowWith } from '@/lib/ops/now-with';
import { listReturns } from '@/lib/ops/returns';
import { listOpsTasks, type OpsTask } from '@/lib/ops/tasks';
import { isOverdue, type IncomingReturn, type PendingReturn, type TriagedReturn } from '@/lib/ops/triage';
import type { SessionProfile } from '@/lib/types';

/** One duty's work. `todo` is what this person must finish; the rest is shown beside it and never counted as theirs. */
export type DutyWork = { tasks: OpsTask[]; returns: PendingReturn[]; /** Dispatch: repairs another team holds, for vehicle planning. */ planning: OpsTask[]; todo: number; urgent: number };
export type OpsWork = {
  duties: Partial<Record<OpsDuty, DutyWork>>;
  returns: PendingReturn[];
  history: TriagedReturn[];
  /** Receiving: approved, not collected yet. For information: never in `todo` or a red number. */
  incoming: IncomingReturn[];
  nowWith: Map<string, NowWith>;
  /** Everything to do, each ticket once however many duties the person holds. */
  todo: number;
  urgent: number;
};

/** What receiving still has to check in, and what the warehouse manager has to confirm (or chase, once it is late). */
export const toCheckIn = (r: PendingReturn) => !r.recommended_bucket;
export const toConfirm = (r: PendingReturn, now: number) => Boolean(r.recommended_bucket) || isOverdue(r.due_at, now);

/**
 * The open work of a Team person, by ONE set of rules, read once per request: Home, the task list and the Bell all count from here, so
 * they can never disagree. Row visibility is decided in Postgres. No price, no customer.
 */
export const loadOpsWork = cache(async (profile: SessionProfile): Promise<OpsWork> => {
  const held = OPS_DUTIES.filter((d) => profile.permissions[d]);
  const now = Date.now();
  if (!held.length) return { duties: {}, returns: [], history: [], incoming: [], nowWith: new Map(), todo: 0, urgent: 0 };
  const triages = held.includes('ops_receiving') || held.includes('ops_warehouse');
  const [tasks, { pending, history, incoming }] = await Promise.all([listOpsTasks(), triages ? listReturns() : { pending: [] as PendingReturn[], history: [] as TriagedReturn[], incoming: [] as IncomingReturn[] }]);
  const watched = tasks.filter((t) => t.duty === 'ops_dispatch' && t.role === 'VIEW');
  const nowWith = watched.length && held.includes('ops_dispatch') ? await nowWithTeams(watched) : new Map<string, NowWith>();

  const duties: OpsWork['duties'] = {};
  const todoIds = new Set<string>();
  const urgentIds = new Set<string>();
  for (const duty of held) {
    const own = tasks.filter((t) => t.duty === duty && t.role === 'OWNER');
    const returns = duty === 'ops_receiving' ? pending.filter(toCheckIn) : duty === 'ops_warehouse' ? pending.filter((r) => toConfirm(r, now)) : [];
    // The warehouse and receiving work returns, not task rows: those tasks are the same tickets again.
    const mine = duty === 'ops_receiving' || duty === 'ops_warehouse' ? [] : own;
    const late = returns.filter((r) => isOverdue(r.due_at, now)).map((r) => r.complaint_id);
    const high = mine.filter((t) => t.priority === 'HIGH').map((t) => t.id);
    [...mine.map((t) => t.id), ...returns.map((r) => r.complaint_id)].forEach((id) => todoIds.add(id));
    [...late, ...high].forEach((id) => urgentIds.add(id));
    duties[duty] = {
      tasks: mine,
      returns,
      // Only while the ticket is open; someone who also holds Service can see that the repair itself is finished, and it drops off.
      planning: duty === 'ops_dispatch' ? watched.filter((t) => t.complaint_status === 'APPROVED' && (!held.includes('ops_service') || nowWith.get(t.complaint_id)?.duties.includes('ops_service'))) : [],
      todo: mine.length + returns.length,
      urgent: late.length + high.length,
    };
  }
  return { duties, returns: pending, history, incoming: held.includes('ops_receiving') ? incoming : [], nowWith, todo: todoIds.size, urgent: urgentIds.size };
});
