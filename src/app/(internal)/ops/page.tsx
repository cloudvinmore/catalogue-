import type { Metadata } from 'next';
import { ChevronRight, ClipboardCheck, QrCode, ShieldAlert } from 'lucide-react';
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
      const late = returns.filter((r) => isOverdue(r.due_at, now)).length;
      const parts = [ready ? `${ready} to confirm` : null, late ? `${late} overdue` : null].filter(Boolean);
      return parts.length ? parts.join(' · ') : queue.emptyTitle;
    }
    const n = tasks.filter((t) => t.duty === queue.key && t.role === 'OWNER').length;
    return n ? `${n} open` : queue.emptyTitle;
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6 pb-24 lg:pb-10">
      <div className="flex min-w-0 items-center gap-3">
        <Avatar name={profile.full_name} src={profile.avatarUrl} className="size-11" />
        <div className="min-w-0">
          <h1 className="text-base font-semibold text-balance text-ink sm:text-lg">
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

      {pickup && profile.role === 'ops_staff' ? <AssignedPickups /> : null}

      {pickup ? (
      <section aria-labelledby="ops-pickup" className="rounded-panel border border-line bg-surface p-5 shadow-sm sm:flex sm:items-center sm:gap-6 sm:p-6">
        <div className="min-w-0 flex-1">
          <h2 id="ops-pickup" className="font-display text-2xl font-semibold tracking-[-0.02em] text-balance text-ink">
            {pickup.title}
          </h2>
          <p className="mt-1.5 text-sm text-pretty text-muted">
            {pickup.emptyTitle}. {pickup.emptyText}
          </p>
        </div>
        <Link href="/pickup" className={buttonVariants({ size: 'lg', className: 'mt-4 w-full sm:mt-0 sm:w-auto' })}>
          <QrCode aria-hidden /> Scan pickup QR
        </Link>
      </section>
      ) : null}

      <PushOptIn userId={profile.id} note="Your phone tells you when a job comes in for you." />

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
                    <span className="block text-[15px] font-medium text-ink">{queue.title}</span>
                    <span className="block text-[13px] text-muted tabular-nums">{summary(queue)}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
