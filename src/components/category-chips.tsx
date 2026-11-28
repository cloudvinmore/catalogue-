import Link from 'next/link';
import type { CategoryChip } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

export const categoryHref = (c: string) => `/catalogue?cat=${encodeURIComponent(c)}`;

const chip = 'shrink-0 whitespace-nowrap rounded-full border px-4 py-2 text-sm font-medium transition-colors';

/** Horizontally scrolling category chips (server component). */
export function CategoryChipRow({ categories, active, className }: { categories: CategoryChip[]; active?: string; className?: string }) {
  return (
    <div className={cn('-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0', className)}>
      <Link href="/catalogue" aria-current={!active ? 'true' : undefined} className={cn(chip, !active ? 'border-ink bg-ink text-white' : 'border-line bg-surface hover:border-line-strong')}>
        All
      </Link>
      {categories.map((c) => (
        <Link
          key={c.category}
          href={categoryHref(c.category)}
          aria-current={active === c.category ? 'true' : undefined}
          className={cn(chip, active === c.category ? 'border-ink bg-ink text-white' : 'border-line bg-surface hover:border-line-strong')}
        >
          {c.category}
        </Link>
      ))}
    </div>
  );
}
