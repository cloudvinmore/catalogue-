'use client';

import { useEffect, useId, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { CalendarClock, Check, ChevronDown, Clock, Loader2, MessageCircle, Phone } from 'lucide-react';
import Link from '@/components/app-link';
import { SegmentBadge } from '@/components/customer-badges';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { draftFromFollowup, FollowupFields, followupPayload, useFollowupDraft } from '@/components/followup-fields';
import { DotList } from '@/components/dot-list';
import { Monogram } from '@/components/monogram';
import { Expand } from '@/components/motion/expand';
import { ScrollRail } from '@/components/ui/scroll-rail';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { diffIstDays, readFollowupNote, todayIstDate, type FollowupRow, type RecentContact } from '@/lib/followups-shared';
import { formatHumanDay, formatMoment, formatRecentDay } from '@/lib/ist-date';
import { whatsappLink } from '@/lib/money';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';
import { rescheduleFollowup, updateFollowupStatus } from './actions';

type Bucket = 'overdue' | 'today' | 'upcoming';
const BUCKETS: { key: Bucket; label: string; dot: string }[] = [
  { key: 'overdue', label: 'Overdue', dot: 'bg-danger' },
  { key: 'today', label: 'Due today', dot: 'bg-gold' },
  { key: 'upcoming', label: 'Upcoming', dot: 'bg-ok' },
];
const PILL: Record<Bucket, string> = { overdue: 'bg-danger/10 text-danger', today: 'bg-gold-soft text-gold-ink', upcoming: 'bg-tint text-ink-2' };
const RECENT_FIRST = 4;

const bucketOf = (dueDate: string, today: string): Bucket => {
  const diff = diffIstDays(dueDate, today);
  return diff < 0 ? 'overdue' : diff === 0 ? 'today' : 'upcoming';
};
const nameOf = (r: { businessName: string | null; customerName: string }) => r.businessName || r.customerName;

const greeting = (contact: string) =>
  `Dear ${contact.trim() || 'Customer'},\n\nThank you for your interest in INDFURN. We would be pleased to assist with any questions about the products we discussed.\n\nWarm regards,\nINDFURN`;

function StatusPill({ bucket }: { bucket: Bucket }) {
  return <span className={cn('inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium whitespace-nowrap', PILL[bucket])}>{BUCKETS.find((b) => b.key === bucket)?.label}</span>;
}

/** The day and time of a follow-up, then what it is about. */
function Plan({ item, className }: { item: FollowupRow; className?: string }) {
  const plan = readFollowupNote(item.note);
  return (
    <div className={cn('flex flex-col gap-2', className)}>
      <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[15px] font-medium text-ink tabular-nums">
        <span className="inline-flex items-center gap-1.5">
          <CalendarClock className="size-4 text-muted" aria-hidden />
          {formatHumanDay(item.dueDate)}
        </span>
        {plan.time ? (
          <span className="inline-flex items-center gap-1.5">
            <Clock className="size-4 text-muted" aria-hidden />
            {plan.time}
          </span>
        ) : null}
        {plan.method ? <span className="font-normal text-ink-2">{plan.method === 'Visit' ? 'Visit' : `By ${plan.method === 'Call' ? 'phone' : plan.method}`}</span> : null}
      </p>
      {plan.note ? <p className="text-[15px] leading-relaxed text-pretty break-words text-ink-2">{plan.note}</p> : null}
    </div>
  );
}

function ContactActions({ mobile, whatsapp, contact, name, primary = false }: { mobile: string; whatsapp: string | null; contact: string; name: string; primary?: boolean }) {
  return (
    <>
      <a href={`tel:+91${mobile}`} aria-label={`Call ${name}`} className={cn(buttonVariants({ variant: primary ? 'default' : 'outline' }), 'px-3')}>
        <Phone className="size-4" aria-hidden /> Call
      </a>
      <a href={whatsappLink(whatsapp || mobile, greeting(contact))} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${name}`} className={cn(buttonVariants({ variant: 'outline' }), 'px-3')}>
        <MessageCircle className="size-4" aria-hidden /> WhatsApp
      </a>
    </>
  );
}

/** Everything the person can do with one follow-up. */
function FollowupActions({ item, busy, onDone, onMove, primary }: { item: FollowupRow; busy: boolean; onDone: () => void; onMove: () => void; primary?: boolean }) {
  return (
    <div className="grid grid-cols-2 gap-2 sm:auto-cols-fr sm:grid-flow-col sm:grid-cols-none">
      <ContactActions mobile={item.mobileNumber} whatsapp={item.whatsappNumber} contact={item.customerName} name={nameOf(item)} primary={primary} />
      <Button type="button" variant="outline" className="px-3" onClick={onMove} disabled={busy} aria-haspopup="dialog">
        Reschedule
      </Button>
      <Button type="button" variant="outline" className="px-3" onClick={onDone} disabled={busy}>
        {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Mark done
      </Button>
    </div>
  );
}

/**
 * The Follow-ups tab: how many are overdue, due today and ahead (each count filters the list), the next one in full with what to
 * do about it, the rest as rows that open in place, and the customers contacted lately.
 */
export function FollowupsTab({ items: initial, counts, recent, viewerId }: { items: FollowupRow[]; counts: Record<Bucket, number>; recent: RecentContact[]; viewerId: string }) {
  const router = useRouter();
  const today = todayIstDate();
  const [items, setItems] = useState(initial);
  const [bucket, setBucket] = useState<Bucket | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [moving, setMoving] = useState<FollowupRow | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [, start] = useTransition();
  useEffect(() => setItems(initial), [initial]);

  const shown = bucket ? items.filter((i) => bucketOf(i.dueDate, today) === bucket) : items;
  const [lead, ...rest] = shown;
  // The rest by when it is due, so an overdue one never sits under a heading that says it can wait.
  const groups = BUCKETS.map((b) => ({ ...b, rows: rest.filter((i) => bucketOf(i.dueDate, today) === b.key) })).filter((g) => g.rows.length);

  function complete(item: FollowupRow) {
    setBusyId(item.id);
    setError(null);
    start(async () => {
      const res = await runSafeAction(() => updateFollowupStatus(item.id, 'DONE'));
      setBusyId(null);
      if (!res.ok) return setError(res.error);
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      showFlash(`Follow-up with ${nameOf(item)} done`);
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-5">
      <ScrollRail as="div" label="Follow-ups by date" className="-mx-4 flex gap-2 px-4 md:mx-0 md:px-0">
        {[{ key: null, label: 'All', dot: null }, ...BUCKETS].map((b) => {
          const n = b.key ? counts[b.key] : counts.overdue + counts.today + counts.upcoming;
          return (
            <button
              key={b.label}
              type="button"
              aria-pressed={bucket === b.key}
              disabled={!n && b.key !== null}
              onClick={() => {
                setBucket(b.key);
                setOpenId(null);
              }}
              className={cn('press-sm inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors disabled:border-line disabled:bg-transparent disabled:text-muted', bucket === b.key ? FILTER_ON : 'border-line-strong bg-surface text-ink enabled:hover:bg-tint')}
            >
              {b.dot ? <span className={cn('size-1.5 rounded-full', n ? b.dot : 'bg-line-strong')} aria-hidden /> : null}
              {b.label}
              <span className="text-muted tabular-nums">{n}</span>
            </button>
          );
        })}
      </ScrollRail>

      {error ? <Alert tone="error">{error}</Alert> : null}

      {lead ? (
        <section aria-labelledby="next-followup" className="flex flex-col gap-3">
          <h2 id="next-followup" className="text-lg font-semibold text-ink">
            Next follow-up
          </h2>
          <article className="rounded-panel border border-line bg-surface shadow-contact">
            <div className="flex flex-col gap-4 p-4 sm:p-5">
              <div className="flex items-start gap-3">
                <Monogram name={nameOf(lead)} />
                <div className="min-w-0 flex-1">
                  <Link href={`/customers/${lead.customerId}`} className="hit-44 relative block text-base leading-snug font-semibold break-words text-ink underline-offset-4 hover:underline">
                    <span className="line-clamp-2">{nameOf(lead)}</span>
                  </Link>
                  <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-ink-2">
                    {lead.town ? <span>{lead.town}</span> : null}
                    <SegmentBadge segment={lead.segment} short />
                  </p>
                  {lead.assignedToName && lead.assignedToId !== viewerId ? <p className="mt-1 text-[13px] text-muted">Assigned to {lead.assignedToName}</p> : null}
                </div>
                <StatusPill bucket={bucketOf(lead.dueDate, today)} />
              </div>
              <Plan item={lead} />
            </div>
            <div className="border-t border-line p-3 sm:px-4">
              <FollowupActions item={lead} busy={busyId === lead.id} onDone={() => complete(lead)} onMove={() => setMoving(lead)} primary />
            </div>
          </article>
        </section>
      ) : (
        <EmptyState icon={<CalendarClock />} title="No open follow-ups">
          Add one when you finish with a customer, or from the customer’s page.
        </EmptyState>
      )}

      {groups.map((g) => (
        <section key={g.key} aria-labelledby={`followups-${g.key}`} className="flex flex-col gap-3">
          <h2 id={`followups-${g.key}`} className="flex items-center gap-2 text-lg font-semibold text-ink">
            <span className={cn('size-2 rounded-full', g.dot)} aria-hidden />
            {g.label}
          </h2>
          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
            {g.rows.map((item) => {
              const open = openId === item.id;
              const plan = readFollowupNote(item.note);
              return (
                <li key={item.id}>
                  <button type="button" aria-expanded={open} onClick={() => setOpenId(open ? null : item.id)} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2 sm:px-5">
                    <span className="min-w-0 flex-1">
                      <span className="line-clamp-2 text-[15px] leading-snug font-semibold break-words text-ink">{nameOf(item)}</span>
                      <span className="mt-1 block text-sm text-ink-2 tabular-nums">
                        <DotList parts={[formatHumanDay(item.dueDate), plan.time, item.town].filter((p): p is string => Boolean(p))} />
                      </span>
                      {plan.note && !open ? <span className="mt-0.5 line-clamp-1 text-sm break-words text-ink-2">{plan.note}</span> : null}
                    </span>
                    <ChevronDown className={cn('size-5 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
                  </button>
                  <Expand open={open}>
                    <div className="flex flex-col gap-4 px-4 pt-1 pb-4 sm:px-5">
                      <Plan item={item} />
                      {item.assignedToName && item.assignedToId !== viewerId ? <p className="text-[13px] text-muted">Assigned to {item.assignedToName}</p> : null}
                      <FollowupActions item={item} busy={busyId === item.id} onDone={() => complete(item)} onMove={() => setMoving(item)} />
                      <Link href={`/customers/${item.customerId}`} className="inline-flex min-h-11 items-center self-start text-sm font-medium text-ink underline underline-offset-4">
                        Open customer
                      </Link>
                    </div>
                  </Expand>
                </li>
              );
            })}
          </ul>
        </section>
      ))}

      <RecentlyContacted recent={recent} />

      {moving ? (
        <RescheduleDialog
          key={moving.id}
          item={moving}
          onClose={() => setMoving(null)}
          onMoved={() => {
            setMoving(null);
            router.refresh();
          }}
        />
      ) : null}
    </div>
  );
}

function RecentlyContacted({ recent }: { recent: RecentContact[] }) {
  const [all, setAll] = useState(false);
  const [openKey, setOpenKey] = useState<string | null>(null);
  if (!recent.length) return null;
  const rows = all ? recent : recent.slice(0, RECENT_FIRST);
  return (
    <section aria-labelledby="recent-contacts" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="recent-contacts" className="text-lg font-semibold text-ink">
          Recently contacted
        </h2>
        {recent.length > RECENT_FIRST ? (
          <button type="button" aria-expanded={all} onClick={() => setAll((v) => !v)} className="inline-flex min-h-11 items-center text-sm font-medium text-ink underline-offset-4 hover:underline">
            {all ? 'Show less' : 'View all'}
          </button>
        ) : null}
      </div>
      <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface">
        {rows.map((c) => {
          const open = openKey === c.key;
          return (
            <li key={c.key}>
              <button type="button" aria-expanded={open} onClick={() => setOpenKey(open ? null : c.key)} className="flex min-h-16 w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-tint/55 focus-visible:-outline-offset-2 sm:px-5">
                <Monogram name={nameOf(c)} className="size-10 text-[13px]" />
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[15px] leading-snug font-semibold break-words text-ink">{nameOf(c)}</span>
                  <span className="mt-1 block text-sm text-ink-2">
                    <DotList parts={[c.what, c.town].filter((p): p is string => Boolean(p))} />
                  </span>
                </span>
                <span className="shrink-0 text-[13px] text-muted tabular-nums">{formatRecentDay(c.at)}</span>
                <ChevronDown className={cn('size-5 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />
              </button>
              <Expand open={open}>
                <div className="flex flex-col gap-3 px-4 pt-1 pb-4 sm:px-5">
                  <div className="text-sm leading-relaxed text-ink-2">
                    <p className="tabular-nums">
                      {formatMoment(c.at)}
                      {c.byName ? `, with ${c.byName}` : ''}
                    </p>
                    <p className="mt-1 text-[15px] whitespace-pre-line break-words text-ink">{c.note ?? 'No notes recorded.'}</p>
                  </div>
                  <div className="grid grid-cols-3 gap-2 max-sm:[&_svg]:hidden sm:flex">
                    <ContactActions mobile={c.mobileNumber} whatsapp={c.whatsappNumber} contact={c.customerName} name={nameOf(c)} />
                    <Link href={`/customers/${c.customerId}`} aria-label={`Open ${nameOf(c)}`} className={cn(buttonVariants({ variant: 'outline' }), 'px-3')}>
                      Open
                    </Link>
                  </div>
                </div>
              </Expand>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function RescheduleDialog({ item, onClose, onMoved }: { item: Pick<FollowupRow, 'id' | 'dueDate' | 'note' | 'businessName' | 'customerName'>; onClose: () => void; onMoved: () => void }) {
  const formId = useId();
  const { draft, patch } = useFollowupDraft(() => draftFromFollowup(item.dueDate, item.note));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    start(async () => {
      const payload = followupPayload(draft);
      const res = await runSafeAction(() => rescheduleFollowup(item.id, payload));
      if (!res.ok) return setError(res.error);
      showFlash(`Follow-up moved to ${formatHumanDay(payload.dueDate)}`);
      onMoved();
    });
  }

  return (
    <FloatingDialog
      open
      onClose={onClose}
      title="Reschedule follow-up"
      note={nameOf(item)}
      busy={pending}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button type="button" variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={pending}>
            {pending ? <Loader2 className="animate-spin" aria-hidden /> : null} Save new date
          </Button>
        </DialogActions>
      }
    >
      <form id={formId} onSubmit={save} className="flex flex-col gap-4">
        <FollowupFields draft={draft} patch={patch} />
        {error ? <Alert tone="error">{error}</Alert> : null}
      </form>
    </FloatingDialog>
  );
}
