import Link from '@/components/app-link';
import { Camera, ImageOff, MessageSquareWarning, Mic } from 'lucide-react';
import { StatusPill } from '@/components/complaints/status-pill';
import { EmptyState } from '@/components/ui/empty-state';
import { complaintDate, type ComplaintTicket } from '@/lib/complaints/shared';

/** The ticket cards on both complaint lists (dealer and staff). */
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
          <TicketCard ticket={t} />
        </li>
      ))}
    </ul>
  );
}

function TicketCard({ ticket: t }: { ticket: ComplaintTicket }) {
  return (
    <Link href={t.href} className="press flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact hover:border-line-strong">
      <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <span className="text-sm font-bold tracking-[-0.01em] tabular-nums" translate="no">
          {t.tokenNo}
        </span>
        <StatusPill status={t.status}>{t.statusText}</StatusPill>
        <span className="ml-auto text-xs text-muted tabular-nums">{complaintDate(t.createdAt)}</span>
      </span>
      <span className="flex gap-3.5">
        <span className="grid size-16 shrink-0 place-items-center overflow-hidden rounded-field bg-tint text-muted">
          {t.thumbUrl ? (
            <img src={t.thumbUrl} alt="" width={64} height={64} loading="lazy" className="size-full object-cover object-[50%_82%] outline-1 -outline-offset-1 outline-black/10" />
          ) : (
            <ImageOff className="size-5" strokeWidth={1.5} aria-hidden />
          )}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-[15px] font-semibold">{t.item ?? 'No product named'}</span>
          {t.firm ? (
            <span className="truncate text-xs text-muted">
              {t.firm}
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
    </Link>
  );
}
