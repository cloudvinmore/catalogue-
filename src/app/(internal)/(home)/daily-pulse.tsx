import Link from 'next/link';
import { Activity, ArrowUpRight, Clock3, Flame, MessageCircle, TrendingUp, Users } from 'lucide-react';
import { brandDot } from '@/components/ui/badge';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { formatINR, whatsappLink } from '@/lib/money';
import type { DailyPulseData } from '@/lib/pulse';
import { cn } from '@/lib/utils';

export function DailyPulseStrip({
  pulse,
  canViewMrp,
  canCreateOrders,
  canOpenOrders,
}: {
  pulse: DailyPulseData;
  canViewMrp: boolean;
  canCreateOrders: boolean;
  canOpenOrders: boolean;
}) {
  const v = pulse.visitsToday;
  const channels = [
    { label: 'Showroom', value: v.showroom },
    { label: 'Phone', value: v.phone },
    { label: 'Expo', value: v.expo },
    { label: 'Field', value: v.field },
  ];

  return (
    <section aria-labelledby="pulse-h" className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="size-4 shrink-0 text-primary" strokeWidth={1.8} aria-hidden />
          <h2 id="pulse-h" className="font-display text-lg font-bold tracking-[-0.02em] text-ink">
            Daily pulse
          </h2>
        </div>
        <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
          {pulse.scope === 'all' ? 'All showroom & teams' : 'Your team'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
        {/* 1. Today's visits */}
        <article className="flex flex-col justify-between gap-3 rounded-card border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="micro">Today&apos;s visits</span>
            <Users className="size-4 shrink-0" strokeWidth={1.7} aria-hidden />
          </div>
          <p className="font-display text-3xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">
            {v.total}
          </p>
          <div className="grid grid-cols-2 gap-1.5 border-t border-line pt-2.5 text-xs text-ink-2 tabular-nums">
            {channels.map((c) => (
              <div key={c.label} className="flex items-center justify-between rounded-tag bg-paper px-2 py-1">
                <span className="text-muted">{c.label}</span>
                <span className="font-semibold text-ink">{c.value}</span>
              </div>
            ))}
          </div>
        </article>

        {/* 2. Quote -> PI conversions this week */}
        <article className="flex flex-col justify-between gap-3 rounded-card border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="micro">PI conversions (week)</span>
            <TrendingUp className="size-4 shrink-0 text-ok" strokeWidth={1.7} aria-hidden />
          </div>
          <div>
            <p className="font-display text-3xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">
              {pulse.conversionsWeek.count}
            </p>
            <p className="mt-1 text-xs text-muted">
              {pulse.conversionsWeek.count === 1 ? 'locked PI this week' : 'locked PIs this week'}
            </p>
          </div>
          <div className="border-t border-line pt-2.5">
            {canViewMrp && pulse.conversionsWeek.totalAmount != null ? (
              <p className="text-sm font-semibold text-ink tabular-nums">
                {formatINR(pulse.conversionsWeek.totalAmount, { whole: true })}{' '}
                <span className="text-xs font-normal text-muted">booked</span>
              </p>
            ) : (
              <p className="text-xs text-muted">Price totals restricted</p>
            )}
          </div>
        </article>

        {/* 3. Idle open drafts (> 3 days old) */}
        <article className="flex flex-col gap-2.5 rounded-card border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="micro">Idle drafts (&gt; 3d)</span>
            <Clock3 className="size-4 shrink-0 text-gold-ink" strokeWidth={1.7} aria-hidden />
          </div>
          {!canCreateOrders ? (
            <p className="text-xs text-muted">Order drafts are restricted for your role.</p>
          ) : pulse.idleDrafts.length === 0 ? (
            <p className="my-auto text-sm text-muted">No drafts idle longer than 3 days.</p>
          ) : (
            <ul className="divide-y divide-line text-xs">
              {pulse.idleDrafts.map((d) => {
                const msg = `Hi ${d.customerName}, checking in from INDFURN regarding your open quotation draft from ${d.daysIdle} days ago.`;
                return (
                  <li key={d.id} className="flex items-center justify-between gap-2 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-0">
                      <p className="truncate font-semibold text-ink">{d.customerName}</p>
                      <p className="text-[11px] text-gold-ink tabular-nums">{d.daysIdle}d idle</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      {d.whatsappNumber ? (
                        <a
                          href={whatsappLink(d.whatsappNumber, msg)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`WhatsApp ${d.customerName}`}
                          title="Send WhatsApp nudge"
                          className="flex size-8 items-center justify-center rounded-full border border-line bg-paper text-ink transition-colors hover:border-primary hover:bg-tint"
                        >
                          <MessageCircle className="size-3.5" aria-hidden />
                        </a>
                      ) : null}
                      {canOpenOrders ? (
                        <Link
                          href={`/orders/${d.id}`}
                          aria-label={`Open draft for ${d.customerName}`}
                          title="Open draft"
                          className="flex size-8 items-center justify-center rounded-full border border-line bg-paper text-ink transition-colors hover:border-primary hover:bg-tint"
                        >
                          <ArrowUpRight className="size-3.5" aria-hidden />
                        </Link>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </article>

        {/* 4. Top 5 most active / quoted products this week */}
        <article className="flex flex-col gap-2.5 rounded-card border border-line bg-surface p-4">
          <div className="flex items-center justify-between gap-2 text-muted">
            <span className="micro">Top products (week)</span>
            <Flame className="size-4 shrink-0 text-primary" strokeWidth={1.7} aria-hidden />
          </div>
          {pulse.topProducts.length === 0 ? (
            <p className="my-auto text-sm text-muted">No quoted or viewed products this week yet.</p>
          ) : (
            <ul className="divide-y divide-line text-xs">
              {pulse.topProducts.map((p) => (
                <li key={p.id} className="py-2 first:pt-0 last:pb-0">
                  <Link href={`/products/${p.id}`} className="group flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 truncate font-semibold text-ink group-hover:text-primary group-hover:underline">
                        <span className={cn('size-1.5 shrink-0 rounded-full', brandDot[p.brand])} aria-hidden />
                        <span className="truncate">{p.name}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted tabular-nums" translate="no">
                        {formatBrandLabel(p.brand)} · {p.skuCode}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-tint px-2 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums">
                      {p.quoteHits > 0 ? `${p.quoteHits} quoted` : `${p.visitHits} viewed`}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </article>
      </div>
    </section>
  );
}
