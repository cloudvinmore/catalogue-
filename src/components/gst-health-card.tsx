import { Loader2, RefreshCw } from 'lucide-react';
import { HealthBadge } from '@/components/customer-badges';
import { Button } from '@/components/ui/button';
import type { FilingState, GstProfile } from '@/lib/gst/types';
import { cn } from '@/lib/utils';

const STATE_STYLE: Record<FilingState, string> = { ON_TIME: 'bg-ok', LATE: 'bg-accent', MISSED: 'bg-danger' };
const STATE_WORD: Record<FilingState, string> = { ON_TIME: 'filed on time', LATE: 'filed late', MISSED: 'not filed' };
const MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthName = (period: string) => `${MONTH[Number(period.slice(5, 7)) - 1]} ${period.slice(0, 4)}`;

/** One row of 12 dots, oldest to newest. Each dot has a text label for screen readers and a hover title. */
function FilingRow({ label, filings, pick }: { label: string; filings: GstProfile['filings']; pick: (f: GstProfile['filings'][number]) => FilingState }) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-16 shrink-0 text-xs font-medium text-muted">{label}</span>
      <ul className="flex flex-1 items-center gap-1.5" aria-label={`${label}, last 12 months`}>
        {filings.map((f) => {
          const st = pick(f);
          return (
            <li key={f.period} title={`${monthName(f.period)}: ${STATE_WORD[st]}`} className="flex flex-1 flex-col items-center gap-1">
              <span className={cn('size-3 rounded-full', STATE_STYLE[st])} role="img" aria-label={`${monthName(f.period)}: ${STATE_WORD[st]}`} />
              <span className="text-[10px] leading-none text-muted">{MONTH[Number(f.period.slice(5, 7)) - 1][0]}</span>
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
  const statusTone = profile.status === 'Active' ? 'text-ok' : 'text-danger';

  return (
    <section aria-label="GST health" className={cn('rounded-2xl border border-line bg-surface p-4', className)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-semibold">{profile.legalName ?? 'GST registration'}</h3>
          {profile.tradeName && profile.tradeName !== profile.legalName ? <p className="text-sm text-muted">Trade name: {profile.tradeName}</p> : null}
        </div>
        <HealthBadge status={profile.health} />
      </div>

      <dl className="mt-3 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-muted">GSTIN</dt>
        <dd className="tabular-nums tracking-[0.03em]">{profile.gstin}</dd>
        <dt className="text-muted">Status</dt>
        <dd className={cn('font-semibold', statusTone)}>{profile.status}</dd>
        {profile.address ? (
          <>
            <dt className="text-muted">Registered address</dt>
            <dd>{profile.address}</dd>
          </>
        ) : null}
      </dl>

      {profile.filings.length ? (
        <div className="mt-4 flex flex-col gap-3 rounded-xl bg-paper p-3">
          <p className="text-sm">
            <span className="font-semibold">{onTime} of {total}</span> returns filed on time in the last 12 months
          </p>
          <FilingRow label="GSTR-1" filings={profile.filings} pick={(f) => f.gstr1} />
          <FilingRow label="GSTR-3B" filings={profile.filings} pick={(f) => f.gstr3b} />
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-ok" /> On time</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-accent" /> Late</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-danger" /> Not filed</span>
          </p>
        </div>
      ) : null}

      {fetchedAt || onRefresh ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          <span>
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
