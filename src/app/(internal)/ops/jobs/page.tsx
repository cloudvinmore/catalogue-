import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { ChevronRight, ClipboardCheck } from 'lucide-react';
import Link from '@/components/app-link';
import { ComplaintFlags } from '@/components/complaints/complaint-flags';
import { TicketNo } from '@/components/complaints/ticket-no';
import { DueBadge } from '@/components/ops/due-badge';
import { PillLinks } from '@/components/pill-links';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { canHandleReturnPickup, type OpsDuty } from '@/lib/auth/permissions';
import { requireRole } from '@/lib/auth/session';
import { complaintStamp } from '@/lib/complaints/shared';
import { istDay, istDayStart } from '@/lib/ist-date';
import { queuesFor, type Queue } from '@/lib/ops/queues';
import { taskTitle } from '@/lib/ops/task-text';
import { listDoneOpsTasks, listOpsTasks, type OpsTask } from '@/lib/ops/tasks';
import { BUCKET_LABEL, type IncomingReturn, type PendingReturn, type TriagedReturn } from '@/lib/ops/triage';
import { loadOpsWork, toCheckIn, toConfirm, type OpsWork } from '@/lib/ops/work';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Tasks' };
export const dynamic = 'force-dynamic';


const RANGES = ['today', 'week', 'all'] as const;
type Range = (typeof RANGES)[number];
const RANGE_LABEL: Record<Range, string> = { today: 'Today', week: 'Last 7 days', all: 'All' };
const DONE_LIMIT = 25;

const WAIT_DAY = 86_400_000;
const waiting = (iso: string, now: number) => {
  const days = Math.floor((now - Date.parse(iso)) / WAIT_DAY);
  return days < 1 ? 'Since today' : `Waiting ${days} ${days === 1 ? 'day' : 'days'}`;
};
const named = (firm: string, item: string | null) => [firm, item ?? 'no product chosen'].join(', ');

type Row = { key: string; /** Without one the row only informs. */ href?: string; title: string; who?: string; /** Town and the reported problem. */ about?: string; meta: React.ReactNode; flags?: React.ReactNode; at: string | null };
type Section = { title: string; note?: string; rows: Row[] };

/** The dealer and the product lead, because the heading above already says what is to be done. `action` where a list mixes two. */
function taskRow(t: OpsTask, now: number, opts: { action?: boolean; who?: string } = {}): Row {
  return {
    key: t.id,
    href: `/ops/jobs/${t.id}`,
    title: named(t.firm, t.item),
    who: opts.who ?? (opts.action ? taskTitle(t.kind, t.duty) : undefined),
    about: [t.city?.trim(), t.description?.trim().split('\n')[0]].filter(Boolean).join(': '),
    meta: (
      <>
        <TicketNo no={t.token_no} />, {waiting(t.created_at, now).toLowerCase()}
        {t.kind === 'PICKUP' && !t.vehicle_no ? ', no vehicle yet' : ''}
        {t.duty === 'ops_dispatch' && t.driver_name ? `, driver ${t.driver_name}` : ''}
        {t.duty === 'ops_dispatch' && t.vehicle_no ? `, vehicle ${t.vehicle_no}` : ''}
      </>
    ),
    flags: <ComplaintFlags className="mt-1.5" priority={t.priority} />,
    at: t.created_at,
  };
}

function doneTaskRow(t: OpsTask): Row {
  return {
    key: t.id,
    href: `/ops/jobs/${t.id}`,
    title: named(t.firm, t.item),
    who: taskTitle(t.kind, t.duty),
    meta: (
      <>
        <TicketNo no={t.token_no} />, done {t.done_at ? complaintStamp(t.done_at) : ''}
        {t.done_by_name ? ` by ${t.done_by_name}` : ''}
      </>
    ),
    at: t.done_at,
  };
}

function pendingRow(r: PendingReturn, now: number): Row {
  return {
    key: r.complaint_id,
    href: `/ops/returns/${r.complaint_id}`,
    title: named(r.firm, r.item),
    who: r.recommended_bucket ? `Receiving suggests: ${BUCKET_LABEL[r.recommended_bucket].label}` : 'Not checked in yet',
    meta: (
      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
        <TicketNo no={r.token_no} />
        <DueBadge dueAt={r.due_at} now={now} />
      </span>
    ),
    at: r.picked_up_at,
  };
}

/** Approved, not collected yet: what to expect, never when. */
function incomingRow(r: IncomingReturn): Row {
  return {
    key: r.complaint_id,
    title: named(r.firm, r.item),
    meta: (
      <>
        <TicketNo no={r.token_no} />
        {r.driver_name ? `, driver ${r.driver_name}` : ', no driver yet'}
        {r.vehicle_no ? `, vehicle ${r.vehicle_no}` : ''}
      </>
    ),
    at: null,
  };
}

function historyRow(r: TriagedReturn): Row {
  return {
    key: r.complaint_id,
    href: `/ops/returns/${r.complaint_id}`,
    title: named(r.firm, r.item),
    who: BUCKET_LABEL[r.confirmed_bucket].label,
    meta: (
      <>
        <TicketNo no={r.token_no} />, {complaintStamp(r.confirmed_at)}
      </>
    ),
    at: r.confirmed_at,
  };
}

/** The open sections of one duty, from the same read Home and the Bell count (`loadOpsWork`): what is to do first, then what only runs alongside. */
async function openSections(duty: OpsDuty, work: OpsWork, now: number): Promise<Section[]> {
  const w = work.duties[duty];
  if (!w) return [];
  const of = (...kinds: string[]) => w.tasks.filter((t) => kinds.includes(t.kind));
  const rest = (...known: string[]) => w.tasks.filter((t) => !known.includes(t.kind));
  switch (duty) {
    case 'ops_receiving':
      return [
        { title: 'To check in', rows: w.returns.map((r) => pendingRow(r, now)) },
        { title: 'With the warehouse manager', note: 'Checked in. Nothing more for you to do.', rows: work.returns.filter((r) => !toCheckIn(r)).map((r) => pendingRow(r, now)) },
        { title: 'To be collected', note: 'Approved returns, not picked up yet.', rows: work.incoming.map(incomingRow) },
      ];
    case 'ops_warehouse': {
      const toCollect = (await listOpsTasks('ops_warehouse')).filter((t) => t.kind === 'COORDINATE' && t.complaint_status === 'APPROVED');
      return [
        { title: 'To confirm', rows: w.returns.filter((r) => r.recommended_bucket).map((r) => pendingRow(r, now)) },
        { title: 'Late, not checked in yet', rows: w.returns.filter(toCheckIn).map((r) => pendingRow(r, now)) },
        { title: 'With Receiving', note: 'Picked up. Receiving checks these in first.', rows: work.returns.filter((r) => !toConfirm(r, now)).map((r) => pendingRow(r, now)) },
        { title: 'To be collected', note: 'Approved returns, not picked up yet.', rows: toCollect.map((t) => taskRow(t, now)) },
      ];
    }
    case 'ops_dispatch':
      return [
        { title: 'Pickups', rows: of('PICKUP').map((t) => taskRow(t, now)) },
        { title: 'To deliver', rows: rest('PICKUP').map((t) => taskRow(t, now, { action: true })) },
        {
          title: 'For vehicle planning',
          note: 'Repairs another team is working on.',
          rows: w.planning.map((t) => {
            const team = work.nowWith.get(t.complaint_id)?.text;
            return taskRow(t, now, { who: team ? `Now with: ${team}` : 'Repair handled by Service' });
          }),
        },
      ];
    case 'ops_service':
      return [
        { title: 'Repair & service', rows: rest('GUIDANCE', 'PART_ID').map((t) => taskRow(t, now)) },
        { title: 'Technical guidance', rows: of('GUIDANCE').map((t) => taskRow(t, now)) },
        { title: 'Spare parts to identify', rows: of('PART_ID').map((t) => taskRow(t, now)) },
      ];
    case 'ops_accounts':
      return [{ title: 'Credit notes to record', rows: w.tasks.map((t) => taskRow(t, now)) }];
  }
}

const pick = <T extends string>(allowed: readonly T[], raw: string | undefined): T | null => allowed.find((a) => a === raw) ?? null;

/**
 * One duty's list at a time, chosen by `?duty=`: To do, or Done with its period. Everything open is always shown, so a task left from
 * yesterday is never hidden. Only the person's own duties can be chosen; someone with none goes to their Home.
 */
export default async function OpsJobsPage({ searchParams }: { searchParams: Promise<{ duty?: string; range?: string; show?: string }> }) {
  const [profile, params] = await Promise.all([requireRole(['super_admin', 'ops_staff']), searchParams]);
  const queues = queuesFor(profile).filter((q): q is Queue & { key: OpsDuty } => q.key !== 'pickup');
  if (params.duty === 'pickup' && canHandleReturnPickup(profile)) redirect('/pickup');
  if (!queues.length) redirect(canHandleReturnPickup(profile) ? '/pickup' : '/ops');
  const work = await loadOpsWork(profile);
  // Without a choice in the address, open where there is something to do.
  const queue = queues.find((q) => q.slug === params.duty) ?? queues.find((q) => work.duties[q.key]?.todo) ?? queues[0];
  const show = pick(['open', 'done'] as const, params.show) ?? 'open';
  const range = pick(RANGES, params.range) ?? 'today';

  const now = Date.now();
  const since = range === 'today' ? istDayStart(istDay()) : new Date(now - (range === 'week' ? 7 : 90) * WAIT_DAY).toISOString();
  const href = (next: { show: 'open' | 'done'; range?: Range }) => {
    const q = new URLSearchParams({ duty: queue.slug });
    if (next.show === 'done') q.set('show', 'done');
    if (next.range) q.set('range', next.range);
    return `/ops/jobs?${q.toString()}`;
  };

  let sections: Section[];
  let note: string | null = null;
  let failed = false;
  if (show === 'open') {
    sections = await openSections(queue.key, work, now);
  } else if (queue.key === 'ops_receiving' || queue.key === 'ops_warehouse') {
    const rows = work.history.filter((h) => h.confirmed_at >= since).map(historyRow);
    sections = [{ title: 'Confirmed returns', rows }];
    if (rows.length >= 20) note = 'Showing the last 20 confirmed returns.';
  } else {
    const done = await listDoneOpsTasks(since, queue.key, DONE_LIMIT);
    failed = !done.ok;
    sections = [{ title: 'Done', rows: done.tasks.map(doneTaskRow) }];
    if (done.tasks.length >= DONE_LIMIT) note = `Showing the last ${DONE_LIMIT}.`;
  }
  sections = sections.filter((s) => s.rows.length);
  const todo = work.duties[queue.key]?.todo ?? 0;
  const chip = (on: boolean) => cn('press-sm inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors', on ? FILTER_ON : 'border-line-strong bg-surface text-ink hover:bg-tint');

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 pb-24 lg:pb-10">
      <h1 className="page-title">Tasks</h1>
      {queues.length > 1 ? (
        <PillLinks
          label="Your work"
          layoutId="ops-duty"
          current={queue.slug}
          items={queues.map((q) => ({ key: q.slug, label: q.title, href: `/ops/jobs?duty=${q.slug}`, count: work.duties[q.key]?.todo || undefined }))}
        />
      ) : null}
      <PillLinks
        variant="segmented"
        label="To do or done"
        layoutId="ops-show"
        current={show}
        items={[
          { key: 'open', label: todo ? `To do (${todo})` : 'To do', href: href({ show: 'open' }) },
          { key: 'done', label: 'Done', href: href({ show: 'done' }) },
        ]}
      />
      {show === 'done' ? (
        <nav aria-label="Period" className="-mt-2 flex flex-wrap gap-2">
          {RANGES.map((r) => (
            <Link key={r} href={href({ show: 'done', range: r })} replace scroll={false} aria-current={range === r ? 'page' : undefined} className={chip(range === r)}>
              {RANGE_LABEL[r]}
            </Link>
          ))}
        </nav>
      ) : null}

      {failed ? (
        <p role="alert" className="rounded-field bg-tint p-3.5 text-sm text-ink-2">
          Unable to load finished tasks. Please try again.
        </p>
      ) : null}

      {show === 'open' && !todo && sections.length ? <p className="text-[15px] text-ink-2">{queue.emptyTitle}. These are for your information.</p> : null}

      {sections.length ? (
        sections.map((s) => (
          <section key={s.title} className="flex flex-col gap-2.5">
            <div>
              <h2 className="text-[15px] font-semibold text-ink tabular-nums">
                {s.title} ({s.rows.length})
              </h2>
              {s.note ? <p className="text-sm text-muted">{s.note}</p> : null}
            </div>
            {/* Two across from 768px; a last one on its own takes the row. */}
            <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {s.rows.map((r) => {
                const body = (
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-medium break-words text-ink">{r.title}</span>
                    {r.who ? <span className="block text-sm break-words text-ink-2">{r.who}</span> : null}
                    {r.about ? <span className="line-clamp-1 text-sm break-words text-ink-2">{r.about}</span> : null}
                    <span className="block text-[13px] break-words text-muted tabular-nums">{r.meta}</span>
                    {r.flags}
                  </span>
                );
                return (
                  <li key={r.key} className="flex min-w-0 flex-col overflow-hidden rounded-card border border-line bg-surface shadow-contact md:last:odd:col-span-2">
                    {r.href ? (
                      <Link href={r.href} className="flex min-h-16 flex-1 items-start gap-3 px-4 py-3 transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2">
                        {body}
                        <ChevronRight className="size-4 shrink-0 self-center text-muted" aria-hidden />
                      </Link>
                    ) : (
                      <div className="flex min-h-16 flex-1 items-start px-4 py-3">{body}</div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      ) : failed ? null : show === 'done' ? (
        <EmptyState
          as="section"
          icon={<ClipboardCheck />}
          title={range === 'today' ? 'Nothing finished yet today' : 'Nothing finished in this period'}
          actions={
            range === 'today' ? (
              <Link href={href({ show: 'done', range: 'week' })} replace scroll={false} className={buttonVariants({ variant: 'outline' })}>
                Show last 7 days
              </Link>
            ) : undefined
          }
        />
      ) : (
        <EmptyState as="section" icon={<ClipboardCheck />} title={queue.emptyTitle}>
          {queue.emptyText}
        </EmptyState>
      )}
      {note ? <p className="text-[13px] text-muted">{note}</p> : null}
    </div>
  );
}
