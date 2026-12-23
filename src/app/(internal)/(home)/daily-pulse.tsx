import Link from '@/components/app-link';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import type { DailyPulseData } from '@/lib/pulse';
import { cn } from '@/lib/utils';

/** Fewer quotations than this say nothing about what customers want. */
const ENOUGH_QUOTES = 3;

/**
 * The day for whoever runs a team. Nothing yet = one calm line, never a row of zeros; only channels that had a visit are named, and
 * "Most requested" waits until there are a few quotations to compare. The owner reads visits in the morning summary above.
 */
export function DailyPulseStrip({ pulse, owner }: { pulse: DailyPulseData; owner: boolean }) {
  const v = pulse.visitsToday;
  const channels = [
    { label: 'showroom', value: v.showroom },
    { label: 'phone', value: v.phone },
    { label: 'expo', value: v.expo },
    { label: 'site', value: v.field },
  ].filter((c) => c.value > 0);
  const quoted = pulse.topProducts.filter((p) => p.quoteHits > 0);
  const top = quoted.reduce((n, p) => n + p.quoteHits, 0) >= ENOUGH_QUOTES ? quoted : [];
  if (owner && !top.length) return null;

  return (
    <section aria-labelledby="pulse-h" className="flex flex-col gap-3">
      <h2 id="pulse-h" className="font-display text-2xl leading-[1.1] text-ink">
        {owner ? 'This week' : 'Your team today'}
      </h2>
      <div className={cn('grid grid-cols-1 gap-3', !owner && top.length > 0 && 'md:grid-cols-2')}>
        {owner ? null : (
          <p className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1 self-start rounded-card border border-line bg-surface px-5 py-4 text-[15px] text-ink-2">
            {v.total ? (
              <>
                <span className="text-2xl leading-none font-semibold tracking-[-0.02em] text-ink tabular-nums">{v.total}</span>
                {v.total === 1 ? 'visit' : 'visits'}
                {channels.length ? <span className="text-sm text-muted tabular-nums">{channels.map((c) => `${c.value} ${c.label}`).join(', ')}</span> : null}
              </>
            ) : (
              'No visits yet today'
            )}
          </p>
        )}
        {top.length ? (
          <article className="rounded-card border border-line bg-surface px-5 py-4">
            <h3 className="text-[15px] font-semibold text-ink">Most quoted this week</h3>
            <ul className="mt-1 divide-y divide-line">
              {top.map((p) => (
                <li key={p.id}>
                  <Link href={`/products/${p.id}`} className="group flex min-h-11 items-center justify-between gap-3 py-2">
                    <span className="min-w-0">
                      <span className="line-clamp-2 text-sm font-medium break-words text-ink group-hover:underline group-hover:underline-offset-4">{p.name}</span>
                      <span className="block text-[13px] text-muted">{formatBrandLabel(p.brand)}</span>
                    </span>
                    <span className="shrink-0 text-sm text-ink-2 tabular-nums">
                      {p.quoteHits} {p.quoteHits === 1 ? 'time' : 'times'}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </article>
        ) : null}
      </div>
    </section>
  );
}
