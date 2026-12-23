import Link from '@/components/app-link';
import { CalendarDays, MessageCircle, Phone } from 'lucide-react';
import { SegmentBadge } from '@/components/customer-badges';
import { Monogram } from '@/components/monogram';
import { buttonVariants } from '@/components/ui/button';
import { VisitLockPill } from '@/components/visit-lock';
import type { CustomerRow as Row } from '@/lib/customers';
import { formatDay, formatMoment, istDay } from '@/lib/ist-date';
import { formatMobile, whatsappHref, type VisitLock } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { QuickStartButton } from './quick-start-button';

const outline = cn(buttonVariants({ variant: 'outline' }), 'relative z-10 px-3');

/**
 * One customer: who, how to reach them, the last interaction beside the next follow-up, and the four things done next. The name's
 * stretched link opens the customer; the buttons sit above it as siblings (a button inside a link is not valid HTML).
 */
export function CustomerRow({
  row,
  href,
  lock,
  attending,
  next,
  followup,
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
  /** Their open draft. */
  openDraft?: string;
  canQuote: boolean;
}) {
  const name = row.business_name || row.full_name;
  const contact = [row.business_name ? row.full_name : null, row.town].filter(Boolean).join(' · ');
  const isAttending = attending?.id === row.id;
  const overdue = followup != null && followup < istDay();

  return (
    <article className="relative flex h-full flex-col rounded-panel border border-line bg-surface shadow-contact transition-colors has-[[data-open]:hover]:border-line-strong">
      <div className="flex items-start gap-3 p-4 sm:px-5">
        <Monogram name={name} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            {/* Its own line on a phone, so the badges below always sit in the same place. */}
            <h3 className="min-w-0 max-sm:w-full sm:max-w-full text-base leading-snug font-semibold text-ink">
              <Link data-open href={href} className="line-clamp-2 break-words after:absolute after:inset-0 after:rounded-panel focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-primary">
                {name}
              </Link>
            </h3>
            <SegmentBadge segment={row.segment} short />
            {row.profile_complete ? null : (
              <span className="ml-auto inline-flex items-center rounded-full bg-gold-soft px-2.5 py-0.5 text-xs font-medium whitespace-nowrap text-gold-ink">Incomplete profile</span>
            )}
          </div>
          {contact ? <p className="mt-2 text-sm break-words text-ink-2">{contact}</p> : null}
          <p className="mt-0.5 text-sm text-ink-2 tabular-nums">{formatMobile(row.mobile_number)}</p>
          {lock ? <VisitLockPill lock={lock} className="mt-2" /> : null}
        </div>
      </div>

      <dl className="mt-auto grid grid-cols-2 divide-x divide-line border-t border-line">
        <div className="min-w-0 px-4 py-3 sm:px-5">
          <dt className="text-[13px] text-muted">Last interaction</dt>
          <dd className="mt-0.5 text-sm font-medium text-ink tabular-nums">{formatMoment(row.last_visited_at)}</dd>
        </div>
        <div className="min-w-0 px-4 py-3 sm:px-5">
          <dt className="flex items-center gap-1.5 text-[13px] text-muted">
            <CalendarDays className="size-4 shrink-0" aria-hidden />
            Next follow-up
          </dt>
          <dd className={cn('mt-0.5 text-sm tabular-nums', !followup ? 'text-muted' : overdue ? 'font-medium text-danger' : 'font-medium text-ink')}>
            {followup ? formatDay(followup) : 'Not scheduled'}
            {overdue ? <span className="sr-only">, overdue</span> : null}
          </dd>
        </div>
      </dl>

      <div className="grid grid-cols-2 gap-2 border-t border-line p-3 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none sm:px-4">
        <a href={`tel:+91${row.mobile_number}`} aria-label={`Call ${name}`} className={outline}>
          <Phone className="size-4" aria-hidden /> Call
        </a>
        <a href={whatsappHref(row.whatsapp_number || row.mobile_number)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${name}`} className={outline}>
          <MessageCircle className="size-4" aria-hidden /> WhatsApp
        </a>
        {openDraft ? (
          <Link href={`/orders/${openDraft}`} aria-label={`View draft for ${name}`} className={outline}>
            View draft
          </Link>
        ) : canQuote && !lock && !isAttending ? (
          <QuickStartButton customerId={row.id} name={name} attendingName={attending?.name} quote variant="outline" className="px-3" />
        ) : null}
        {isAttending ? (
          <Link href="/catalogue" aria-label={`Open catalogue for ${name}`} className={cn(buttonVariants(), 'relative z-10 px-3', !openDraft && 'max-sm:col-span-2')}>
            Open catalogue
          </Link>
        ) : lock ? null : (
          <QuickStartButton customerId={row.id} name={name} attendingName={attending?.name} next={next} className={cn('px-3', !openDraft && !canQuote && 'max-sm:col-span-2')} />
        )}
      </div>
    </article>
  );
}
