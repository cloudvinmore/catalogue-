import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { ChevronRight, ClipboardCheck, QrCode, ShieldAlert, TriangleAlert } from 'lucide-react';
import Link from '@/components/app-link';
import { AssignedPickups } from '@/components/ops/assigned-pickups';
import { FindShortcuts } from '@/components/ops/find-shortcuts';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { canHandleReturnPickup, isOpsDriver, opsFunctions, type OpsDuty } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/roles';
import { requireRole } from '@/lib/auth/session';
import { queuesFor, type Queue } from '@/lib/ops/queues';
import { taskTitle } from '@/lib/ops/task-text';
import { isOverdue } from '@/lib/ops/triage';
import { loadOpsWork, type DutyWork } from '@/lib/ops/work';
import { OpsShowcase } from './ops-showcase';

export const metadata: Metadata = { title: 'Operations' };

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

type Urgent = { key: string; why: string; what: string; who: string; href: string };

/** The tasks that cannot wait, named, each with its own way in. */
function urgentTasks(duties: Partial<Record<OpsDuty, DutyWork>>): Urgent[] {
  const now = Date.now();
  const out = new Map<string, Urgent>();
  for (const w of Object.values(duties)) {
    for (const r of w.returns)
      if (isOverdue(r.due_at, now))
        out.set(r.complaint_id, { key: r.complaint_id, why: 'Overdue', what: r.recommended_bucket ? 'Confirm the return' : 'Check in the return', who: [r.firm, r.item].filter(Boolean).join(', '), href: `/ops/returns/${r.complaint_id}` });
    for (const t of w.tasks)
      if (t.priority === 'HIGH') out.set(t.id, { key: t.id, why: 'High priority', what: taskTitle(t.kind, t.duty), who: [t.firm, t.item].filter(Boolean).join(', '), href: `/ops/jobs/${t.id}` });
  }
  return [...out.values()];
}

const SUMMARY: Record<OpsDuty, string> = { ops_dispatch: 'to do', ops_receiving: 'to check in', ops_warehouse: 'to do', ops_service: 'to do', ops_accounts: 'to record' };

/** Home of the Operations team: work first, then finding a product. No price or customer read. */
export default async function OpsHomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const [profile, { denied }] = await Promise.all([requireRole(['super_admin', 'ops_staff']), searchParams]);
  // A driver's day is the pickup list.
  if (!denied && isOpsDriver(profile) && canHandleReturnPickup(profile)) redirect('/pickup');
  const queues = queuesFor(profile);
  const pickup = queues.some((q) => q.key === 'pickup');
  const duties = queues.filter((q): q is Queue & { key: OpsDuty } => q.key !== 'pickup');
  const work = await loadOpsWork(profile);
  const urgent = urgentTasks(work.duties);
  const finds = can(profile, 'catalogue');
  const team = opsFunctions(profile.role, profile.department, profile.permissions)[0] ?? 'your team';

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-col gap-6 pb-24 lg:pb-10">
      <div className="min-w-0">
        <h1 className="font-display text-[28px] leading-[1.1] text-balance text-ink lg:text-[40px]">
          {greeting()}, {profile.full_name.split(/\s+/)[0]}
        </h1>
        <p className="mt-1 text-sm text-muted">{profile.designation ?? opsFunctions(profile.role, profile.department, profile.permissions)[0] ?? 'Operations'}</p>
      </div>

      {denied ? (
        <div role="alert" className="flex flex-col gap-3 rounded-card border border-gold/40 bg-gold-soft/50 p-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-5 shrink-0 text-gold-ink" aria-hidden />
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-ink">This page is not available to your account</p>
              <p className="mt-0.5 text-ink-2">Contact the owner if you require access.</p>
            </div>
          </div>
          <Link href="/ops" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'self-start sm:self-auto' })}>
            Dismiss
          </Link>
        </div>
      ) : null}

      {urgent.length ? (
        <section aria-labelledby="ops-urgent" className="flex flex-col gap-3 rounded-panel border border-danger/30 bg-danger/8 p-4 sm:p-5">
          <h2 id="ops-urgent" className="flex items-center gap-2 text-sm font-semibold text-danger">
            <TriangleAlert className="size-4 shrink-0" aria-hidden />
            {urgent.length === 1 ? urgent[0].why : `${urgent.length} urgent tasks`}
          </h2>
          <ul className="flex flex-col divide-y divide-danger/15">
            {urgent.slice(0, 3).map((u) => (
              <li key={u.key} className="flex flex-col gap-3 py-3 first:pt-0 last:pb-0 sm:flex-row sm:items-center">
                <span className="min-w-0 flex-1">
                  <span className="block text-[17px] leading-snug font-semibold break-words text-ink">{u.what}</span>
                  <span className="mt-0.5 block text-sm break-words text-ink-2">{u.who}</span>
                </span>
                <Link href={u.href} aria-label={`Open task: ${u.what}, ${u.who}`} className={buttonVariants({ variant: urgent.length === 1 ? 'default' : 'outline', className: 'max-sm:w-full' })}>
                  Open task
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {/* From 768px: the work on the left, pickups and finding a product on the right. A column alone takes the full width. */}
      <div className="grid items-start gap-6 md:grid-cols-2">
      {duties.length || !pickup ? (
      <div className="flex min-w-0 flex-col gap-6 md:only:col-span-2">
      {duties.length ? (
        <section aria-labelledby="ops-queues" className="flex flex-col gap-3">
          <h2 id="ops-queues" className="text-[15px] font-semibold text-ink">
            Your tasks
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface shadow-contact">
            {duties.map((queue) => {
              const w = work.duties[queue.key];
              const planning = w?.planning.length ?? 0;
              return (
                <li key={queue.key}>
                  <Link href={`/ops/jobs?duty=${queue.slug}`} className="flex min-h-16 items-center gap-3 px-4 py-3 transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2 sm:px-5">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[15px] font-medium text-ink">{queue.title}</span>
                      <span className={w?.todo ? 'block text-sm font-medium text-ink tabular-nums' : 'block text-sm text-muted'}>{w?.todo ? `${w.todo} ${SUMMARY[queue.key]}` : queue.emptyTitle}</span>
                      {planning ? <span className="block text-sm text-muted tabular-nums">For vehicle planning ({planning})</span> : null}
                      {queue.key === 'ops_receiving' && work.incoming.length ? <span className="block text-sm text-muted tabular-nums">To be collected ({work.incoming.length})</span> : null}
                    </span>
                    <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {/* Production and Support have no queue of their own: say so rather than leave the page looking unfinished. */}
      {!duties.length && !pickup ? (
        <EmptyState as="section" icon={<ClipboardCheck />} title={`No task list for ${team}`}>
          Complaint tasks go to Dispatch, Receiving, Warehouse, Service and Accounts.{finds ? ' You can look up any product here.' : ''}
        </EmptyState>
      ) : null}
      </div>
      ) : null}

      {pickup || finds ? (
      <div className="flex min-w-0 flex-col gap-6 md:only:col-span-2">
      {pickup ? (
        <section aria-labelledby="ops-pickup" className="flex flex-col gap-3">
          <div className="flex flex-col gap-3 rounded-panel border border-line bg-surface p-4 shadow-contact sm:p-5">
            <div className="min-w-0 flex-1">
              <h2 id="ops-pickup" className="text-[15px] font-semibold text-ink">
                Return pickups
              </h2>
              <p className="mt-0.5 text-sm text-pretty text-muted">Scan the QR on the dealer’s phone when you collect an item.</p>
            </div>
            <Link href="/pickup?scan=1" className={buttonVariants({ variant: 'outline', className: 'w-full' })}>
              <QrCode aria-hidden /> Scan pickup QR
            </Link>
          </div>
          {profile.role === 'ops_staff' ? <AssignedPickups quiet /> : null}
        </section>
      ) : null}

      {finds ? <FindShortcuts profile={profile} /> : null}
      </div>
      ) : null}
      </div>

      {/* Last, in its own boundary: the work never waits for photos. Price-free for everyone. */}
      {finds ? (
        <Suspense fallback={null}>
          <OpsShowcase />
        </Suspense>
      ) : null}
    </div>
  );
}
