import Link from '@/components/app-link';
import { ChevronRight, Tag } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Calm, clearly separated entry card for the standalone Promotions catalogue (`/promotions` or `/dealer/promotions`).
 * Sits cleanly outside the regular 3-brand strip/switcher so Promotions is never mixed into VESLA, Wonderwud or General.
 */
export function PromoEntryBanner({
  href,
  title = 'Promotions',
  summary,
  windowLabel,
  className,
}: {
  href: string;
  title?: string;
  /** Staff: e.g. `"142 clearance pieces across 24 models"`; Dealer: e.g. `"24 clearance models"` (never raw piece counts). */
  summary: string;
  windowLabel?: string | null;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'press group flex min-h-14 items-center justify-between gap-3 rounded-card border border-gold/40 bg-gold-soft/45 px-4 py-3 shadow-contact transition-colors hover:border-gold/65 hover:bg-gold-soft/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
        className,
      )}
    >
      <span className="flex min-w-0 items-center gap-3">
        <span aria-hidden className="flex size-9 shrink-0 items-center justify-center rounded-full bg-surface text-gold-ink ring-1 ring-gold/30">
          <Tag className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-[15px] leading-snug font-semibold text-ink">{title}</span>
          <span className="mt-0.5 block truncate text-[13px] text-gold-ink tabular-nums">
            {summary}
            {windowLabel ? ` · ${windowLabel}` : ''}
          </span>
        </span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-gold-ink transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
    </Link>
  );
}
