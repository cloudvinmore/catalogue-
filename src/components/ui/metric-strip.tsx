import Link from '@/components/app-link';
import { cn } from '@/lib/utils';

export type Metric = {
  key: string;
  label: string;
  /** Null = could not be read. */
  value: number | null;
  href?: string;
  /** A calm status dot before the caption (follow-ups). */
  dot?: string;
};

const cell = 'flex min-h-[76px] min-w-0 flex-col items-center justify-center gap-1.5 px-1.5 py-3 text-center sm:px-3';

/**
 * One hairline-divided row of figures. Figures share one baseline and captions wrap to at most two short lines, so four fit a
 * 375px phone without shrinking the type. A figure with somewhere to go is a link.
 */
export function MetricStrip({ metrics, label, className }: { metrics: Metric[]; label: string; className?: string }) {
  if (!metrics.length) return null;
  return (
    <div role="group" aria-label={label} className={cn('grid auto-cols-fr grid-flow-col divide-x divide-line overflow-hidden rounded-panel border border-line bg-surface shadow-contact', className)}>
      {metrics.map((m) => {
        const body = (
          <>
            <span className={cn('text-[22px] leading-none font-semibold tracking-[-0.02em] tabular-nums', m.value ? 'text-ink' : 'text-muted')}>{m.value ?? '–'}</span>
            <span className="flex min-h-8 items-start justify-center gap-1.5 text-[12px] leading-4 font-medium text-pretty text-ink-2 sm:min-h-4 sm:text-[13px]">
              {m.dot ? <span className={cn('mt-[5px] size-1.5 shrink-0 rounded-full', m.dot)} aria-hidden /> : null}
              {m.label}
            </span>
          </>
        );
        return m.href ? (
          <Link key={m.key} href={m.href} className={cn(cell, 'transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary')}>
            {body}
          </Link>
        ) : (
          <div key={m.key} className={cell}>
            {body}
          </div>
        );
      })}
    </div>
  );
}
