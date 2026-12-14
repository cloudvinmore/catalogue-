import Link from '@/components/app-link';
import { brandDot } from '@/components/ui/badge';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { whatsappLink } from '@/lib/money';
import type { DailyPulseData } from '@/lib/pulse';
import { cn } from '@/lib/utils';

/** 36px pill for the dense draft rows; hit-44 keeps the tap target at 44px. */
const actionPill =
  'press-sm hit-44 inline-flex h-9 items-center rounded-full border border-line bg-paper px-3 text-xs font-semibold text-ink hover:border-primary hover:bg-tint';

export function DailyPulseStrip({
  pulse,
  canCreateOrders,
  canOpenOrders,
}: {
  pulse: DailyPulseData;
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
        <h2 id="pulse-h" className="font-display text-lg font-bold tracking-[-0.02em] text-ink">
          Daily pulse
        </h2>
        <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted">
          {pulse.scope === 'all' ? 'All teams' : 'Your team'}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {/* 1. Today's visits */}
        <article className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4">
          <h3 className="micro text-muted">Visits today</h3>
          <p className="text-4xl leading-none font-bold tracking-[-0.03em] text-ink tabular-nums">{v.total}</p>
          <dl className="grid grid-cols-2 gap-1.5 border-t border-line pt-2.5 text-xs tabular-nums">
            {channels.map((c) => (
              <div key={c.label} className="flex items-center justify-between gap-2 rounded-tag bg-paper px-2 py-1">
                <dt className="text-muted">{c.label}</dt>
                <dd className="text-sm font-bold text-ink">{c.value}</dd>
              </div>
            ))}
          </dl>
        </article>

        {/* 2. Idle open drafts (> 3 days old) */}
        <article className="flex flex-col gap-2.5 rounded-card border border-line bg-surface p-4">
          <h3 className="micro text-muted">Old drafts</h3>
          {!canCreateOrders ? (
            <p className="my-auto text-sm text-muted">No draft access</p>
          ) : pulse.idleDrafts.length === 0 ? (
            <p className="my-auto text-sm text-muted">All caught up</p>
          ) : (
            <ul className="divide-y divide-line text-xs">
              {pulse.idleDrafts.map((d) => {
                const msg = `Hi ${d.customerName}, INDFURN here. Just following up on your furniture enquiry.`;
                return (
                  <li key={d.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-2 py-2 first:pt-0 last:pb-0">
                    <div className="min-w-28 flex-1">
                      <p className="truncate text-[13px] font-semibold text-ink">{d.customerName}</p>
                      <p className="text-[11px] font-medium text-gold-ink tabular-nums">{d.daysIdle} days ago</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {d.whatsappNumber ? (
                        <a
                          href={whatsappLink(d.whatsappNumber, msg)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={`WhatsApp ${d.customerName}`}
                          className={actionPill}
                        >
                          WhatsApp
                        </a>
                      ) : null}
                      {canOpenOrders ? (
                        <Link href={`/orders/${d.id}`} aria-label={`Open draft for ${d.customerName}`} className={actionPill}>
                          Open
                        </Link>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </article>

        {/* 3. Top 5 most active / quoted products this week */}
        <article className="flex flex-col gap-2.5 rounded-card border border-line bg-surface p-4">
          <h3 className="micro text-muted">Top this week</h3>
          {pulse.topProducts.length === 0 ? (
            <p className="my-auto text-sm text-muted">Nothing this week</p>
          ) : (
            <ul className="divide-y divide-line text-xs">
              {pulse.topProducts.map((p) => (
                <li key={p.id} className="py-2 first:pt-0 last:pb-0">
                  <Link href={`/products/${p.id}`} className="group flex items-center justify-between gap-2">
                    <span className="min-w-0 flex-1">
                      <span className="flex items-start gap-1.5 text-[13px] font-semibold text-ink group-hover:text-primary group-hover:underline">
                        <span className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', brandDot[p.brand])} aria-hidden />
                        <span className="line-clamp-2 min-w-0 break-words">{p.name}</span>
                      </span>
                      <span className="mt-0.5 block truncate text-[11px] text-muted tabular-nums" translate="no">
                        {formatBrandLabel(p.brand)} · {p.skuCode}
                      </span>
                    </span>
                    <span className="shrink-0 rounded-full bg-tint px-2 py-0.5 text-[11px] font-medium text-ink-2 tabular-nums">
                      <span className="text-[13px] font-bold text-ink">{p.quoteHits > 0 ? p.quoteHits : p.visitHits}</span>{' '}
                      {p.quoteHits > 0 ? 'quoted' : 'viewed'}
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
