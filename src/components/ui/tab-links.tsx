import Link from '@/components/app-link';
import { CountBadge } from '@/components/count-badge';
import { cn } from '@/lib/utils';

export type TabLink = { key: string; label: string; href: string; count?: number | null; /** Waiting for this person: a red number, left out at zero. */ due?: number };

/** Primary tabs of a page: words on a hairline, the current one underlined. Each is its own address, so these are links. */
export function TabLinks({ items, current, label, className }: { items: TabLink[]; current: string; label: string; className?: string }) {
  return (
    <nav aria-label={label} className={cn('flex border-b border-line-strong', className)}>
      {items.map((t) => {
        const on = t.key === current;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? 'page' : undefined}
            className={cn(
              'relative inline-flex min-h-12 flex-1 items-center justify-center gap-1.5 px-4 text-[15px] whitespace-nowrap transition-colors after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:rounded-full focus-visible:-outline-offset-2 sm:flex-none sm:px-6',
              on ? 'font-semibold text-ink after:bg-primary' : 'font-medium text-muted hover:text-ink',
            )}
          >
            {t.label}
            {t.count != null ? <span className="text-sm font-medium text-muted tabular-nums">{t.count}</span> : null}
            {t.due ? <CountBadge n={t.due} /> : null}
          </Link>
        );
      })}
    </nav>
  );
}
