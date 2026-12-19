import { Loader2, RefreshCw } from 'lucide-react';
import { HealthBadge } from '@/components/customer-badges';
import { Button } from '@/components/ui/button';
import type { FilingState, GstProfile } from '@/lib/gst/types';
import { cn } from '@/lib/utils';

const STATE_STYLE: Record<FilingState, string> = { ON_TIME: 'bg-ok', LATE: 'bg-accent', MISSED: 'bg-danger', UNKNOWN: 'bg-line-strong' };
const STATE_WORD: Record<FilingState, string> = { ON_TIME: 'filed on time', LATE: 'filed late', MISSED: 'not filed', UNKNOWN: 'filed, date unclear' };
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (period: string) => `${MONTH[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

/** One row of 12 dots, oldest to newest. Each dot has a text label for screen readers and a hover title. */
function FilingRow({ label, filings, pick }: { label: string; filings: GstProfile['filings']; pick: (f: GstProfile['filings'][number]) => FilingState }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 shrink-0 text-[11px] font-semibold tracking-[0.06em] text-muted uppercase tabular-nums">{label}</span>
      <ul className="flex min-w-0 flex-1 items-center gap-1 sm:gap-1.5" aria-label={`${label}, last 12 months`}>
        {filings.map((f) => {
          const st = pick(f);
          return (
            <li key={f.period} title={`${monthName(f.period)}: ${STATE_WORD[st]}`} className="flex min-w-0 flex-1 flex-col items-center gap-1">
              <span className={cn('size-2.5 rounded-full sm:size-3', STATE_STYLE[st])} role="img" aria-label={`${monthName(f.period)}: ${STATE_WORD[st]}`} />
              <span className="text-[10px] leading-none text-muted tabular-nums">{MONTH[Number(f.period.slice(5, 7)) - 1][0]}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** GST health summary. Presentational and non-blocking: it informs the salesperson, it never prevents saving a visitor. */
export function GstHealthCard({
  profile,
  cached,
  fetchedAt,
  expired,
  onRefresh,
  refreshing,
  className,
}: {
  profile: GstProfile;
  cached?: boolean;
  fetchedAt?: string;
  expired?: boolean;
  onRefresh?: () => void;
  refreshing?: boolean;
  className?: string;
}) {
  const onTime = profile.filings.reduce((n, f) => n + (f.gstr1 === 'ON_TIME' ? 1 : 0) + (f.gstr3b === 'ON_TIME' ? 1 : 0), 0);
  const total = profile.filings.length * 2;
  const statusPill =
    profile.status === 'Active' ? 'border-ok/25 bg-ok/[0.07] text-ok' : 'border-danger/25 bg-danger/[0.06] text-danger';

  return (
    <section aria-label="GST health" className={cn('rounded-card border border-line bg-surface p-5 sm:p-6', className)}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="font-display text-[22px] leading-snug font-medium tracking-[-0.01em] text-ink break-words">{profile.legalName ?? 'GST registration'}</h3>
          {profile.tradeName && profile.tradeName !== profile.legalName ? <p className="mt-0.5 text-sm text-muted break-words">Trade name: {profile.tradeName}</p> : null}
        </div>
        <HealthBadge status={profile.health} />
      </div>

      <dl className="mt-4 divide-y divide-line border-t border-line text-sm">
        <div className="grid gap-1 py-2.5 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-4">
          <dt className="micro text-muted">GSTIN</dt>
          <dd className="font-medium tracking-[0.04em] text-ink tabular-nums break-all">{profile.gstin}</dd>
        </div>
        <div className="grid gap-1 py-2.5 sm:grid-cols-[10rem_1fr] sm:items-center sm:gap-4">
          <dt className="micro text-muted">Status</dt>
          <dd>
            <span className={cn('inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium', statusPill)}>{profile.status}</span>
          </dd>
        </div>
        {profile.address ? (
          <div className="grid gap-1 py-2.5 sm:grid-cols-[10rem_1fr] sm:items-baseline sm:gap-4">
            <dt className="micro text-muted">Registered address</dt>
            <dd className="leading-relaxed text-ink-2 break-words">{profile.address}</dd>
          </div>
        ) : null}
      </dl>

      {profile.filings.length ? (
        <div className="mt-4 flex flex-col gap-3 rounded-panel border border-line bg-tint/45 p-4">
          <p className="text-sm text-ink-2">
            <span className="font-semibold text-ink tabular-nums">
              {onTime} of {total}
            </span>{' '}
            returns filed on time in the last 12 months
          </p>
          <FilingRow label="GSTR-1" filings={profile.filings} pick={(f) => f.gstr1} />
          <FilingRow label="GSTR-3B" filings={profile.filings} pick={(f) => f.gstr3b} />
          <p className="flex flex-wrap gap-x-4 gap-y-1 pt-0.5 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-ok" aria-hidden /> On time
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-accent" aria-hidden /> Late
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full bg-danger" aria-hidden /> Not filed
            </span>
          </p>
        </div>
      ) : null}

      {fetchedAt || onRefresh ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3.5 text-xs text-muted">
          <span className="tabular-nums">
            {cached ? 'Saved result' : 'Fresh result'}
            {fetchedAt ? `, checked ${new Date(fetchedAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}` : ''}
            {expired ? '. This result is more than 30 days old.' : ''}
          </span>
          {onRefresh ? (
            <Button variant="outline" size="sm" onClick={onRefresh} disabled={refreshing}>
              {refreshing ? <Loader2 className="animate-spin" /> : <RefreshCw />} Refresh GST
            </Button>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
