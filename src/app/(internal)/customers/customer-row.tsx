import Link from '@/components/app-link';
import { MessageCircle, Phone } from 'lucide-react';
import { SegmentBadge } from '@/components/customer-badges';
import { StatusDot } from '@/components/ledger';
import { buttonVariants } from '@/components/ui/button';
import { VisitLockPill } from '@/components/visit-lock';
import type { CustomerRow as Row } from '@/lib/customers';
import { formatDay, istDay } from '@/lib/ist-date';
import { isB2B, SESSION_BRAND_LABEL, whatsappHref, type SessionBrand, type VisitChannel, type VisitLock } from '@/lib/customer-shared';
import { cn } from '@/lib/utils';
import { QuickStartButton } from './quick-start-button';

const CHANNEL_SHORT: Record<VisitChannel, string> = { SHOWROOM: 'Showroom', PHONE: 'Phone', EXPO: 'Expo', FIELD: 'Field' };

const TIME = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kolkata' });
const DATE = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

/** "11:45 AM" for today, "12 Dec, 11:45 AM" for any other day (India time). */
function visitTime(iso: string): string {
  const d = new Date(iso);
  return istDay(d) === istDay() ? TIME.format(d) : `${DATE.format(d)}, ${TIME.format(d)}`;
}

const contactButton = 'press-sm relative z-10 flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-surface text-ink-2 transition-colors hover:bg-tint hover:text-ink';

const signal = 'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap tabular-nums';

/** "Overdue", "Follow-up · Today" or "Follow-up · 24 Dec". */
function FollowupSignal({ date }: { date: string }) {
  const today = istDay();
  if (date < today) return <span className={cn(signal, 'bg-danger/10 text-danger')}>Overdue</span>;
  const day = date === today ? 'Today' : formatDay(date).replace(/ \d{4}$/, '');
  return <span className={cn(signal, 'bg-gold-soft text-gold-ink')}>Follow-up · {day}</span>;
}

/**
 * One ledger row: who, their type, how to reach them, the latest visit and Start. The whole row opens the customer through the
 * name's stretched link; Call, WhatsApp and Start sit above it as siblings (a button inside a link is not valid HTML).
 */
export function CustomerRow({
  row,
  href,
  lock,
  attending,
  next,
  followup,
  openDraft,
}: {
  row: Row;
  href: string;
  lock?: VisitLock;
  attending: { id: string; name: string } | null;
  next?: string;
  /** Earliest open follow-up date (YYYY-MM-DD). */
  followup?: string;
  openDraft?: boolean;
}) {
  const business = isB2B(row.segment) ? row.business_name : null;
  const name = business || row.full_name;
  const visit = row.visits[0];
  const context = [
    visit ? CHANNEL_SHORT[visit.channel] : null,
    row.visit_count <= 1 ? 'New' : `Visit #${row.visit_count}`,
    visit?.brand_presented ? SESSION_BRAND_LABEL[visit.brand_presented as SessionBrand] : null,
    visitTime(visit?.visited_at ?? row.last_visited_at),
  ]
    .filter(Boolean)
    .join(', ');
  const isAttending = attending?.id === row.id;

  return (
    <div
      className={cn(
        'relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-1.5 px-4 py-3 transition-colors duration-150 hover:bg-tint/60 sm:px-5 md:grid-cols-[minmax(0,1fr)_auto_6.5rem] md:gap-x-5 md:gap-y-0.5',
        "[grid-template-areas:'who_who'_'phone_action'_'visit_visit'] md:[grid-template-areas:'who_phone_action'_'visit_phone_action']",
      )}
    >
      <div className="min-w-0 [grid-area:who]">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
          <Link href={href} className="max-w-full truncate text-[15px] font-bold text-ink after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-primary">
            {name}
          </Link>
          <SegmentBadge segment={row.segment} short label={row.segment === 'B2B_UNREGISTERED' ? 'Dealer' : undefined} />
          {row.profile_complete ? null : <StatusDot dot="bg-accent">Incomplete</StatusDot>}
        </div>
        {business ? <p className="truncate text-[13px] text-ink-2">{row.full_name}</p> : null}
      </div>

      <div className="flex items-center gap-2 [grid-area:phone]">
        <span className="text-sm whitespace-nowrap text-ink tabular-nums">{row.mobile_number.replace(/^(\d{5})(\d{5})$/, '$1 $2')}</span>
        <div className="ml-auto flex gap-2 md:ml-1">
          <a href={`tel:+91${row.mobile_number}`} aria-label={`Call ${name}`} className={contactButton}>
            <Phone className="size-4" aria-hidden />
          </a>
          <a href={whatsappHref(row.whatsapp_number || row.mobile_number)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${name}`} className={contactButton}>
            <MessageCircle className="size-4" aria-hidden />
          </a>
        </div>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 [grid-area:visit]">
        <p className="text-xs text-muted tabular-nums">{context}</p>
        {followup ? <FollowupSignal date={followup} /> : null}
        {openDraft ? <span className={cn(signal, 'bg-tint text-ink-2')}>Open draft</span> : null}
        {lock ? <VisitLockPill lock={lock} /> : null}
      </div>

      <div className="justify-self-end [grid-area:action]">
        {isAttending ? (
          <Link href="/catalogue" className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'relative z-10 h-11 px-4')} aria-label={`Open catalogue for ${name}`}>
            Open
          </Link>
        ) : lock ? null : (
          <QuickStartButton customerId={row.id} name={name} attendingName={attending?.name} next={next} />
        )}
      </div>
    </div>
  );
}
