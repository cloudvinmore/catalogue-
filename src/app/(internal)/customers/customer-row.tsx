import Link from '@/components/app-link';
import { MissingBadge, SegmentBadge } from '@/components/customer-badges';
import { DotList } from '@/components/dot-list';
import { Monogram } from '@/components/monogram';
import { VisitLockPill } from '@/components/visit-lock';
import type { CustomerRow as Row } from '@/lib/customers';
import { formatHumanDay, formatRecentDay, istDay } from '@/lib/ist-date';
import { formatMobile, type VisitLock } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { CustomerRowActions } from './customer-row-actions';

/**
 * One customer, short enough to scan: who, how to reach them and the one date that matters, then at most two badges beside one main
 * button and `⋯`. The name's stretched link opens the customer; the buttons sit above it as siblings (a button inside a link is not
 * valid HTML).
 */
export function CustomerRow({
  row,
  href,
  lock,
  attending,
  next,
  followup,
  showSalesperson,
  openDraft,
  canQuote,
}: {
  row: Row;
  href: string;
  lock?: VisitLock;
  attending: { id: string; name: string } | null;
  next?: string;
  /** Earliest open follow-up date (YYYY-MM-DD). */
  followup?: string;
  /** The owner and managers see everyone's customers, so the card says whose this is. */
  showSalesperson: boolean;
  /** Their open draft. */
  openDraft?: string;
  canQuote: boolean;
}) {
  const name = row.business_name || row.full_name;
  // The number first: whatever is too long for the line, it is never the number that gets cut.
  const reach = [formatMobile(row.mobile_number), row.business_name ? row.full_name : null, row.town].filter((p): p is string => Boolean(p));
  const isAttending = attending?.id === row.id;
  const overdue = followup != null && followup < istDay();
  const whose = [showSalesperson ? (row.salesperson ? `With ${row.salesperson}` : 'No salesperson yet') : null, openDraft ? 'Draft open' : null].filter((p): p is string => Boolean(p));

  return (
    <article className="relative flex h-full flex-col gap-2.5 rounded-card border border-line bg-surface p-3 pl-3.5 shadow-contact transition-colors has-[[data-open]:hover]:border-line-strong">
      <div className="flex items-start gap-3">
        <Monogram name={name} />
        <div className="min-w-0 flex-1">
          <h3 className="text-base leading-snug font-semibold text-ink">
            <Link data-open href={href} className="line-clamp-2 break-words after:absolute after:inset-0 after:rounded-card focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-primary">
              {name}
            </Link>
          </h3>
          <p className="mt-0.5 truncate text-sm text-ink-2 tabular-nums">
            <DotList parts={reach} />
          </p>
          <p className="mt-0.5 truncate text-[13px] text-muted tabular-nums">
            <span className={cn(followup && (overdue ? 'font-medium text-danger' : 'font-medium text-ink-2'))}>
              {followup ? `${overdue ? 'Follow-up due' : 'Follow-up'} ${lowerDay(formatHumanDay(followup))}` : `Last contact ${lowerDay(formatRecentDay(row.last_visited_at))}`}
            </span>
            {whose.length ? ' · ' : null}
            <DotList parts={whose} />
          </p>
        </div>
      </div>
      <div className="mt-auto flex items-center gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <SegmentBadge segment={row.segment} short />
          {lock ? <VisitLockPill lock={lock} /> : <MissingBadge brief gstMissing={row.gstMissing} complete={row.profile_complete} href={`/customers/${row.id}${row.profile_complete ? '?edit=1' : '#complete-profile'}`} />}
        </div>
        <CustomerRowActions id={row.id} name={name} mobile={row.mobile_number} whatsapp={row.whatsapp_number || row.mobile_number} attendingName={attending?.name} isAttending={isAttending} locked={Boolean(lock)} next={next} openDraft={openDraft} canQuote={canQuote} />
      </div>
    </article>
  );
}

/** "today" inside a sentence; a date keeps its capitals ("21 Dec"). */
const lowerDay = (day: string) => day.replace(/^[TY]/, (c) => c.toLowerCase());
