import Link from '@/components/app-link';
import { ChevronRight, Tag } from 'lucide-react';
import { cn } from '@/lib/utils';

const GOLD = 'border border-gold/40 bg-gold-soft/45 text-gold-ink transition-colors hover:border-gold/65 hover:bg-gold-soft/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const models = (n: number) => `${n.toLocaleString('en-IN')} ${n === 1 ? 'model' : 'models'}`;

/**
 * Promotions beside the three brand pictures: a narrow gold tile, not a fourth picture, so it reads as another place and never as a
 * brand. Same height as the pictures. A campaign title that would not fit the tile is spoken in full and shown as "Promotions".
 */
export function PromoEntryTile({ href, title, count, className }: { href: string; title: string; count: number; className?: string }) {
  return (
    <Link href={href} aria-label={`${title}, ${models(count)}`} className={cn('press flex w-[82px] shrink-0 flex-col items-center justify-center gap-0.5 rounded-card px-1 text-center shadow-contact md:w-[132px]', GOLD, className)}>
      <Tag className="size-4 md:size-5" aria-hidden />
      <span className="max-w-full truncate text-xs leading-tight font-semibold text-ink md:mt-0.5 md:text-[15px]">{title.length > 11 ? 'Promotions' : title}</span>
      <span className="text-xs leading-tight tabular-nums md:text-[13px]">{models(count)}</span>
    </Link>
  );
}

/** Promotions as one pill of a row (inside a brand, or while a customer is attended to). `count` is that brand's own. */
export function PromoEntryPill({ href, title, count, className }: { href: string; title: string; count: number; className?: string }) {
  return (
    <Link href={href} aria-label={`${title}, ${models(count)}`} className={cn('press-sm hit-44 inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-semibold whitespace-nowrap', GOLD, className)}>
      <Tag className="size-3.5" aria-hidden />
      <span className="max-w-40 truncate text-ink">{title}</span>
      <span className="tabular-nums">{count}</span>
    </Link>
  );
}

/**
 * The dealer catalogue's way into `/dealer/promotions`: one slim line under the header.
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
  /** For example `"24 clearance models"`; never a piece count on a dealer screen. */
  summary: string;
  windowLabel?: string | null;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        'press group flex min-h-11 items-center gap-2.5 rounded-card px-3.5 py-2 shadow-contact',
        GOLD,
        className,
      )}
    >
      <Tag className="size-4 shrink-0" aria-hidden />
      <span className="shrink-0 text-sm font-semibold text-ink">{title}</span>
      <span className="min-w-0 flex-1 truncate text-[13px] tabular-nums">
        {summary}
        {windowLabel ? ` · ${windowLabel}` : ''}
      </span>
      <ChevronRight className="size-4 shrink-0 transition-transform duration-200 group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
    </Link>
  );
}
