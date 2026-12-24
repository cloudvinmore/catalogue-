import 'server-only';
import { TASK_LABEL, dutyName } from '@/lib/complaints/shared';
import type { OpsTask } from '@/lib/ops/tasks';
import { createClient } from '@/lib/supabase/server';

export type NowWith = { duties: string[]; text: string };

type Holder = { duty: string; kind: string };

function add(out: Map<string, NowWith>, complaintId: string, t: Holder) {
  const row = out.get(complaintId) ?? { duties: [], text: '' };
  row.duties.push(t.duty);
  row.text = [row.text, `${dutyName(t.duty)} (${TASK_LABEL[t.kind] ?? t.kind})`].filter(Boolean).join(', ');
  out.set(complaintId, row);
}

/**
 * Which team holds each ticket now ("Service (Repair & service)"). `ops_list_tasks` says so itself (063: `open_with`). Before 063 it is
 * read with the person's OWN session, where row security shows a duty's tasks only to people who hold it, so someone with Dispatch alone
 * gets no entry and the screen says who does the repair instead. Never read this with the service role.
 */
export async function nowWithTeams(tasks: Pick<OpsTask, 'complaint_id' | 'open_with'>[]): Promise<Map<string, NowWith>> {
  const out = new Map<string, NowWith>();
  const done = new Set<string>();
  const ask = new Set<string>();
  for (const t of tasks) {
    if (done.has(t.complaint_id)) continue;
    if (!t.open_with) {
      ask.add(t.complaint_id);
      continue;
    }
    done.add(t.complaint_id);
    for (const h of t.open_with) add(out, t.complaint_id, h);
  }
  if (!ask.size) return out;
  const { data, error } = await (await createClient()).from('complaint_tasks').select('complaint_id, duty, kind').in('complaint_id', [...ask]).eq('role', 'OWNER').eq('status', 'OPEN');
  if (error) {
    console.error('[ops] now with', error.message);
    return out;
  }
  for (const t of (data ?? []) as (Holder & { complaint_id: string })[]) add(out, t.complaint_id, t);
  return out;
}
