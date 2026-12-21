import Link from '@/components/app-link';
import { Camera, ImageOff, MessageSquareWarning, Mic } from 'lucide-react';
import { ContactButtons } from '@/components/complaints/contact-buttons';
import { StatusPill } from '@/components/complaints/status-pill';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { ComplaintFlags } from '@/components/complaints/complaint-flags';
import { complaintDate, ticketLabel, type ComplaintTicket } from '@/lib/complaints/shared';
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
          {t.contact ? <StaffCard ticket={t} contact={t.contact} /> : <Link href={t.href} className="press flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact hover:border-line-strong">
            <TicketBody ticket={t} />
          </Link>}
        </li>
      ))}
    </ul>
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
            {contact.mobile ? <span className="tabular-nums"> · {contact.mobile}</span> : null}
          </p>
        ) : null}
        <div className="flex gap-2">
          <ContactButtons contact={contact} tokenNo={t.tokenNo} />
          <Link href={t.href} aria-label={`${toInspect ? 'Assess' : 'Open'} ${ticketLabel(t.tokenNo)}`} className={cn(buttonVariants(), 'min-w-0 flex-1 px-2 text-[13px]')}>
            {toInspect ? 'Assess' : 'Open'}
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
        <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-field bg-tint text-muted">
          {t.thumbUrl ? (
            <img src={t.thumbUrl} alt="" width={64} height={64} loading="lazy" className="size-full object-cover object-[50%_82%] outline-1 -outline-offset-1 outline-black/10" />
          ) : (
            <ImageOff className="size-5" strokeWidth={1.5} aria-hidden />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          {/* A staff card leads with the firm; a dealer's own list leads with the piece. */}
          <span className="truncate text-[15px] font-semibold">{t.contact ? t.firm : (t.item ?? 'No product named')}</span>
          {t.contact ? (
            <span className="truncate text-xs text-muted">
              {t.item ?? 'No product named'}
              {t.dealerCode ? ` · ${t.dealerCode}` : ''}
            </span>
          ) : null}
          {t.preview ? <span className="mt-1 line-clamp-2 text-[13px] leading-snug break-words text-ink-2">{t.preview}</span> : null}
          {t.hasVoice || t.photoCount ? (
            <span className="mt-1.5 flex flex-wrap gap-1.5 text-[11px] font-medium text-ink-2">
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
