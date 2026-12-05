'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowRight, CalendarCheck2, Check, Loader2, MessageCircle, Phone } from 'lucide-react';
import { updateFollowupStatus } from '@/app/(internal)/customers/actions';
import { SegmentBadge } from '@/components/customer-badges';
import { CountBadge } from '@/components/count-badge';
import { showFlash } from '@/components/flash';
import { Button } from '@/components/ui/button';
import { formatDueBadge, todayIstDate, type FollowupRow } from '@/lib/followups-shared';
import { whatsappLink } from '@/lib/money';
import { cn } from '@/lib/utils';

/**
 * Home card showing open follow-ups due today or overdue for `manage_customers` users, with 1-tap Call, WhatsApp, and Done.
 */
export function TodayFollowupsCard({
  initialItems,
  upcomingCount,
  viewerId,
}: {
  initialItems: FollowupRow[];
  upcomingCount: number;
  viewerId: string;
}) {
  const router = useRouter();
  const [items, setItems] = useState(initialItems);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const today = todayIstDate();

  useEffect(() => {
    setItems(initialItems);
  }, [initialItems]);

  function markDone(item: FollowupRow) {
    setBusyId(item.id);
    setError(null);
    start(async () => {
      const res = await updateFollowupStatus(item.id, 'DONE');
      if (!res.ok) {
        setError(res.error);
        setBusyId(null);
        return;
      }
      setItems((prev) => prev.filter((x) => x.id !== item.id));
      showFlash(`Marked ${item.businessName || item.customerName} done`);
      setBusyId(null);
      router.refresh();
    });
  }

  return (
    <section aria-labelledby="followups-home-h" className="rounded-card border border-line bg-surface p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CalendarCheck2 className="size-[18px] shrink-0 text-primary" strokeWidth={1.8} aria-hidden />
          <h2 id="followups-home-h" className="font-display text-lg font-bold tracking-[-0.02em] text-ink">
            Today&apos;s Follow-ups
          </h2>
          {items.length > 0 ? <CountBadge n={items.length} className="h-6 min-w-6 px-2 text-xs" /> : null}
        </div>
        <Link href="/customers" className="inline-flex min-h-9 items-center gap-1 text-xs font-semibold text-ink-2 underline-offset-4 hover:text-ink hover:underline">
          Customers <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>

      {error ? (
        <p role="alert" className="mt-2 text-xs text-danger">
          {error}
        </p>
      ) : null}

      {items.length === 0 ? (
        <p className="mt-2 text-sm text-muted tabular-nums">
          All caught up for today.{upcomingCount > 0 ? ` ${upcomingCount} upcoming ${upcomingCount === 1 ? 'reminder' : 'reminders'} scheduled ahead.` : ''}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-line border-t border-line">
          {items.map((item) => {
            const label = item.businessName || item.customerName;
            const badge = formatDueBadge(item.dueDate, today);
            const wa = item.whatsappNumber || item.mobileNumber;
            const msg = `Hello ${item.customerName}, following up from INDFURN regarding your showroom discussion.`;
            return (
              <li key={item.id} className="flex flex-col justify-between gap-3 py-3 first:pt-3 last:pb-0 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Link href={`/customers/${item.customerId}`} className="truncate text-sm font-semibold text-ink hover:text-primary hover:underline">
                      {label}
                    </Link>
                    <SegmentBadge segment={item.segment} short />
                    <span
                      className={cn(
                        'inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums',
                        badge.overdue ? 'bg-danger/10 text-danger' : 'bg-gold-soft text-gold-ink',
                      )}
                    >
                      {badge.label}
                    </span>
                    {item.assignedToName && item.assignedToId !== viewerId ? (
                      <span className="text-[11px] text-muted">· {item.assignedToName}</span>
                    ) : null}
                  </div>
                  {item.businessName ? <p className="mt-0.5 truncate text-xs text-muted">{item.customerName}</p> : null}
                  {item.note ? <p className="mt-1 line-clamp-2 text-xs text-ink-2">{item.note}</p> : null}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <a
                    href={`tel:+91${item.mobileNumber}`}
                    className="press-sm inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-paper px-3 text-xs font-semibold text-ink transition-colors hover:border-line-strong hover:bg-tint"
                  >
                    <Phone className="size-3.5" aria-hidden /> Call
                  </a>
                  <a
                    href={whatsappLink(wa, msg)}
                    target="_blank"
                    rel="noreferrer"
                    className="press-sm inline-flex h-10 items-center gap-1.5 rounded-full border border-line bg-paper px-3 text-xs font-semibold text-ink transition-colors hover:border-primary hover:bg-tint"
                  >
                    <MessageCircle className="size-3.5" aria-hidden /> WhatsApp
                  </a>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pending && busyId === item.id}
                    onClick={() => markDone(item)}
                  >
                    {pending && busyId === item.id ? <Loader2 className="animate-spin" aria-hidden /> : <Check aria-hidden />} Done ✓
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
