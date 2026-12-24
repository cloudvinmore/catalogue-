import Link from '@/components/app-link';
import { Camera, MessageSquareWarning, Mic } from 'lucide-react';
import { ContactButtons } from '@/components/complaints/contact-buttons';
import { StatusPill } from '@/components/complaints/status-pill';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ComplaintFlags } from '@/components/complaints/complaint-flags';
import { ageText, complaintAge, complaintDate, ticketLabel, type ComplaintTicket } from '@/lib/complaints/shared';
import { cn } from '@/lib/utils';
import { TicketNo } from '@/components/complaints/ticket-no';

/** The ticket cards on both complaint lists (dealer and staff). Staff cards carry the dealer's contact and three actions. */
export function ComplaintList({ tickets, emptyTitle, emptyText, emptyAction }: { tickets: ComplaintTicket[]; emptyTitle: string; emptyText: string; emptyAction?: React.ReactNode }) {
  if (!tickets.length) {
    return (
      <EmptyState icon={<MessageSquareWarning />} title={emptyTitle} actions={emptyAction}>
        {emptyText}
      </EmptyState>
    );
  }
  return (
    <ul className="flex flex-col gap-3">
      {tickets.map((t, i) => (
        <li key={t.id} className="stagger-in" style={{ '--i': i } as React.CSSProperties}>
          {t.contact && (t.status === 'CLOSED' || t.status === 'REJECTED') ? <ClosedRow ticket={t} /> : t.contact ? <StaffCard ticket={t} contact={t.contact} /> : <Link href={t.href} className="press flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact hover:border-line-strong">
            <TicketBody ticket={t} />
          </Link>}
        </li>
      ))}
    </ul>
  );
}

/** A finished ticket on a staff list: one quiet line that opens it. */
function ClosedRow({ ticket: t }: { ticket: ComplaintTicket }) {
  return (
    <Link href={t.href} className="press flex min-h-14 items-center gap-3 rounded-card border border-line bg-surface px-4 py-2.5 hover:border-line-strong">
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium text-ink">
          {t.firm}
          {t.item ? <span className="font-normal text-muted">, {t.item}</span> : null}
        </span>
        <span className="block text-[13px] text-muted tabular-nums">
          <TicketNo no={t.tokenNo} />
        </span>
      </span>
      <span className="shrink-0 text-right text-[13px] text-muted">
        <span className="block">{t.statusText}</span>
        <span className="block tabular-nums">{complaintDate(t.createdAt)}</span>
      </span>
    </Link>
  );
}

function StaffCard({ ticket: t, contact }: { ticket: ComplaintTicket; contact: NonNullable<ComplaintTicket['contact']> }) {
  const toInspect = t.status === 'REGISTERED' || t.status === 'AWAITING_INSPECTION';
  return (
    <div className="flex flex-col rounded-card border border-line bg-surface shadow-contact">
      <Link href={t.href} className="press flex flex-col gap-3 rounded-card p-4 pb-3">
        <TicketBody ticket={t} />
      </Link>
      <div className="flex flex-col gap-2 border-t border-line px-4 pt-3 pb-4">
        {contact.name || contact.mobile ? (
          <p className="truncate text-[13px] text-ink-2">
            <span className="font-semibold text-ink">{contact.name ?? 'Dealer'}</span>
            {contact.mobile ? <span className="ml-2 tabular-nums">{contact.mobile}</span> : null}
          </p>
        ) : null}
        <div className="flex gap-2">
          <ContactButtons contact={contact} tokenNo={t.tokenNo} />
          <Link href={t.href} aria-label={`${toInspect ? 'Check' : 'Open'} ${ticketLabel(t.tokenNo)}`} className={cn(buttonVariants({ variant: toInspect ? 'default' : 'outline' }), 'min-w-0 flex-1 px-2')}>
            {toInspect ? 'Check' : 'Open'}
          </Link>
        </div>
      </div>
    </div>
  );
}

function TicketBody({ ticket: t }: { ticket: ComplaintTicket }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <TicketNo no={t.tokenNo} className="text-sm font-bold tracking-[-0.01em] tabular-nums" />
        {/* On a phone the date sits beside the ticket number; from sm it moves to the right edge, after the status. */}
        <span className="text-xs text-muted tabular-nums sm:order-last sm:ml-auto">{complaintDate(t.createdAt)}</span>
        <StatusPill status={t.status}>{t.statusText}</StatusPill>
      </span>
      {/* Staff lists only: a dealer ticket is never built with these. */}
      {t.contact ? <ComplaintFlags priority={t.contact.priority} /> : null}
      <span className="flex gap-3.5">
        {t.thumbUrl ? (
          <img src={t.thumbUrl} alt="" width={64} height={64} loading="lazy" className="size-16 shrink-0 rounded-field bg-tint object-cover object-[50%_82%] outline-1 -outline-offset-1 outline-black/10" />
        ) : null}
        <span className="flex min-w-0 flex-1 flex-col">
          {/* A staff card leads with the firm; a dealer's own list leads with the piece. */}
          <span className="truncate text-[15px] font-semibold">{t.contact ? t.firm : (t.item ?? 'No product chosen')}</span>
          {t.contact ? (
            <span className="truncate text-[13px] text-muted">
              {t.item ?? 'No product chosen'}
            </span>
          ) : null}
          {t.waitingOn ? (
            <span className="mt-1 text-[13px] font-medium text-ink-2">
              With {t.waitingOn}, {complaintAge(t.createdAt) ? `open ${ageText(complaintAge(t.createdAt))}` : 'opened today'}
            </span>
          ) : null}
          {t.preview ? <span className="mt-1 line-clamp-2 text-[13px] leading-snug break-words text-ink-2">{t.preview}</span> : null}
          {t.hasVoice || t.photoCount ? (
            <span className="mt-1.5 flex flex-wrap gap-1.5 text-xs font-medium text-ink-2">
              {t.hasVoice ? (
                <span className="inline-flex items-center gap-1 rounded-tag bg-tint px-1.5 py-0.5">
                  <Mic className="size-3" aria-hidden /> Voice note
                </span>
              ) : null}
              {t.photoCount ? (
                <span className="inline-flex items-center gap-1 rounded-tag bg-tint px-1.5 py-0.5 tabular-nums">
                  <Camera className="size-3" aria-hidden /> {t.photoCount} {t.photoCount === 1 ? 'photo' : 'photos'}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
      </span>
    </>
  );
}
