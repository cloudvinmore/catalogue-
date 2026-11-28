import Link from 'next/link';
import type { CategoryChip } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

export const categoryHref = (c: string) => `/catalogue?cat=${encodeURIComponent(c)}`;

/** Horizontally scrolling category keyword chips (server component). */
export function CategoryChipRow({ categories, active, className }: { categories: CategoryChip[]; active?: string; className?: string }) {
  return (
    <div className={cn('-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]', className)}>
      <Link
        href="/catalogue"
        className={cn('shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-sm', !active && 'border-ink bg-ink text-white')}
      >
        All
      </Link>
      {categories.map((c) => (
        <Link
          key={c.category}
          href={categoryHref(c.category)}
          aria-current={active === c.category ? 'true' : undefined}
          className={cn(
            'shrink-0 rounded-full border border-line bg-surface px-3 py-1.5 text-sm whitespace-nowrap',
            active === c.category && 'border-ink bg-ink text-white',
          )}
        >
          {c.category}
        </Link>
      ))}
    </div>
  );
}
