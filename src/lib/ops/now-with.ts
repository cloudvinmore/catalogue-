import 'server-only';
import { TASK_LABEL, dutyName } from '@/lib/complaints/shared';
import type { OpsTask } from '@/lib/ops/tasks';
import { createClient } from '@/lib/supabase/server';

export type NowWith = { duties: string[]; text: string };

/**
 * Which team holds each ticket now ("Service (Repair & service)"), read with the person's OWN session: row security shows a duty's
 * tasks only to people who hold it (and to approvers), so someone with Dispatch alone gets no entry here and the screen says who does
 * the repair instead. Never read this with the service role to fill that gap: what other teams have open is closed to them on purpose.
 */
export async function nowWithTeams(tasks: Pick<OpsTask, 'complaint_id'>[]): Promise<Map<string, NowWith>> {
  const out = new Map<string, NowWith>();
  const ids = [...new Set(tasks.map((t) => t.complaint_id))];
  if (!ids.length) return out;
  const { data, error } = await (await createClient()).from('complaint_tasks').select('complaint_id, duty, kind').in('complaint_id', ids).eq('role', 'OWNER').eq('status', 'OPEN');
  if (error) {
    console.error('[ops] now with', error.message);
    return out;
  }
  for (const t of (data ?? []) as { complaint_id: string; duty: string; kind: string }[]) {
    const row = out.get(t.complaint_id) ?? { duties: [], text: '' };
    row.duties.push(t.duty);
    row.text = [row.text, `${dutyName(t.duty)} (${TASK_LABEL[t.kind] ?? t.kind})`].filter(Boolean).join(', ');
    out.set(t.complaint_id, row);
  }
  return out;
}
