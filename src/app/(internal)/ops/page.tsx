import type { Metadata } from 'next';
import { Suspense } from 'react';
import { AlertTriangle, ChevronRight, ClipboardCheck, QrCode, ShieldAlert } from 'lucide-react';
import Link from '@/components/app-link';
import { Avatar } from '@/components/avatar';
import { AssignedPickups } from '@/components/ops/assigned-pickups';
import { PushOptIn } from '@/components/push-opt-in';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { opsFunctions } from '@/lib/auth/permissions';
import { requireRole } from '@/lib/auth/session';
import { queuesFor } from '@/lib/ops/queues';
import { listReturns } from '@/lib/ops/returns';
import { listOpsTasks } from '@/lib/ops/tasks';
import { isOverdue, type PendingReturn } from '@/lib/ops/triage';
import { OpsShowcase } from './ops-showcase';

export const metadata: Metadata = { title: 'Team' };

function greeting(): string {
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hour12: false, timeZone: 'Asia/Kolkata' }).format(new Date())) % 24;
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** Home of the INDFURN Team app: the pickup scanner for whoever handles return pickups, then one row per queue the person works from. No price or customer read. */
export default async function OpsHomePage({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const [profile, { denied }] = await Promise.all([requireRole(['super_admin', 'ops_staff']), searchParams]);
  const queues = queuesFor(profile);
  const pickup = queues.find((q) => q.key === 'pickup');
  const duties = queues.filter((q) => q.key !== 'pickup');
  const noDuty = duties.length === 0;
  const triages = profile.permissions.ops_receiving || profile.permissions.ops_warehouse;
  const [tasks, returns] = await Promise.all([noDuty ? [] : listOpsTasks(), triages ? listReturns().then((r) => r.pending) : ([] as PendingReturn[])]);
  const now = Date.now();
  /** What a queue's row says under its name. Receiving and the warehouse count returns; the others count open tasks. */
  const summary = (queue: (typeof duties)[number]) => {
    if (queue.key === 'ops_receiving') {
      const n = returns.filter((r) => !r.recommended_bucket).length;
      return n ? `${n} to check in` : queue.emptyTitle;
    }
    if (queue.key === 'ops_warehouse') {
      const ready = returns.filter((r) => r.recommended_bucket).length;
      return ready ? `${ready} to confirm` : queue.emptyTitle;
    }
    const n = tasks.filter((t) => t.duty === queue.key && t.role === 'OWNER').length;
    return n ? `${n} open` : queue.emptyTitle;
  };

  /** The red pill beside a queue's name: high priority open jobs, or (warehouse) overdue returns. */
  const pill = (queue: (typeof duties)[number]) => {
    if (queue.key === 'ops_warehouse') {
      const late = returns.filter((r) => isOverdue(r.due_at, now)).length;
      return late ? `${late} overdue` : null;
    }
    if (queue.key === 'ops_receiving') return null;
    const high = tasks.filter((t) => t.duty === queue.key && t.role === 'OWNER' && t.priority === 'HIGH').length;
    return high ? `${high} high priority` : null;
  };
  const urgentByQueue = duties.map((q) => {
    if (q.key === 'ops_warehouse') return { q, n: returns.filter((r) => isOverdue(r.due_at, now)).length };
    if (q.key === 'ops_receiving') return { q, n: 0 };
    return { q, n: tasks.filter((t) => t.duty === q.key && t.role === 'OWNER' && t.priority === 'HIGH').length };
  });
  // Overdue returns are the warehouse's, but receiving may be the only desk the person holds: send them where they can act.
  const overdueReturns = returns.filter((r) => isOverdue(r.due_at, now)).length;
  const urgent = urgentByQueue.reduce((sum, u) => sum + u.n, 0) + (profile.permissions.ops_warehouse ? 0 : overdueReturns);
  const urgentTarget = urgentByQueue.find((u) => u.n > 0)?.q ?? (overdueReturns ? duties.find((d) => d.key === 'ops_receiving') : undefined);

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={profile.full_name} src={profile.avatarUrl} className="size-11" />
        <div className="min-w-0">
          <h1 className="font-display text-2xl leading-tight font-medium tracking-[-0.01em] text-balance text-ink sm:text-[28px]">
            {greeting()}, {profile.full_name.split(/\s+/)[0]}
          </h1>
          <p className="text-xs text-muted">{profile.designation ?? (opsFunctions(profile.role, profile.department, profile.permissions)[0] === 'Driver' ? 'Driver' : 'INDFURN Team')}</p>
        </div>
      </div>

      {denied ? (
        <div role="alert" className="flex flex-col gap-3 rounded-card border border-gold/40 bg-gold-soft/50 p-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <ShieldAlert className="mt-0.5 size-[18px] shrink-0 text-gold-ink" aria-hidden />
            <div className="min-w-0 text-sm">
              <p className="font-semibold text-ink">That page is not part of your account</p>
              <p className="mt-0.5 text-[13px] text-ink-2">Ask the owner if you need it.</p>
            </div>
          </div>
          <Link href="/ops" className={buttonVariants({ variant: 'outline', size: 'sm', className: 'self-start sm:self-auto' })}>
            Dismiss
          </Link>
        </div>
      ) : null}

      {urgent > 0 && urgentTarget ? (
        <section aria-label="Urgent jobs" className="flex flex-col gap-3 rounded-card border border-danger/30 bg-danger/8 p-4 sm:flex-row sm:items-center">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-ink">
                {urgent} urgent {urgent === 1 ? 'job' : 'jobs'}
              </p>
              <p className="text-[13px] text-ink-2">High priority or past due</p>
            </div>
          </div>
          <Link href={`/ops/jobs?duty=${urgentTarget.slug}&range=all`} className={buttonVariants({ variant: 'outline', className: 'self-start sm:self-auto' })}>
            Open jobs
          </Link>
        </section>
      ) : null}

      {pickup && profile.role === 'ops_staff' ? <AssignedPickups /> : null}

      {/* Phones scan from the dock's Scan tab, so the card below is for tablets and up. */}
      {pickup ? (
      <section aria-labelledby="ops-pickup" className="hidden items-center gap-3 rounded-panel border border-line bg-surface p-4 shadow-sm sm:flex sm:gap-6 sm:p-6">
        <div className="min-w-0 flex-1">
          <h2 id="ops-pickup" className="font-display text-xl font-semibold tracking-[-0.02em] text-balance text-ink sm:text-2xl">
            {pickup.title}
          </h2>
          <p className="mt-1.5 text-sm text-pretty text-muted">
            {pickup.emptyTitle}. {pickup.emptyText}
          </p>
        </div>
        <Link href="/pickup" className={buttonVariants({ size: 'lg', className: 'shrink-0 sm:px-7' })}>
          <QrCode aria-hidden /> Scan pickup QR
        </Link>
      </section>
      ) : null}

      {!queues.length ? (
        <EmptyState as="section" icon={<ClipboardCheck />} title="No jobs for your account">
          If you should be receiving jobs here, ask the owner.
        </EmptyState>
      ) : null}

      {noDuty ? null : (
        <section aria-labelledby="ops-queues" className="flex flex-col gap-3">
          <h2 id="ops-queues" className="text-sm font-semibold text-ink">
            Your queues
          </h2>
          <ul className="divide-y divide-line/80 overflow-hidden rounded-panel border border-line bg-surface shadow-sm">
            {duties.map((queue) => (
              <li key={queue.key}>
                <Link href={`/ops/jobs?duty=${queue.slug}`} className="flex min-h-16 items-center gap-3 px-5 py-3 transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2">
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[15px] font-medium text-ink">
                      {queue.title}
                      {pill(queue) ? <span className="rounded-full bg-danger px-2 py-0.5 text-[11px] leading-4 font-semibold text-on-primary">{pill(queue)}</span> : null}
                    </span>
                    <span className="block text-[13px] text-muted tabular-nums">{summary(queue)}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}

      {queues.length > 0 ? <PushOptIn userId={profile.id} note="Your phone tells you when a job comes in for you." /> : null}

      {/* Below the queues, in its own boundary: the queues never wait for the banner or the photos. Price-free for everyone. */}
      <Suspense fallback={null}>
        <OpsShowcase />
      </Suspense>
    </div>
  );
}
