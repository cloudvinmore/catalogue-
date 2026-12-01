import Link from 'next/link';
import type { CategoryChip } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

/** `brand` keeps an explicitly chosen catalogue (?brand=) while the category changes. */
export const categoryHref = (c: string, brand?: string) => `/catalogue?${brand ? `brand=${brand}&` : ''}cat=${encodeURIComponent(c)}`;

const chip = 'shrink-0 whitespace-nowrap rounded-full border px-4 py-2 text-[13.5px] font-medium transition-colors duration-200';

/** Horizontally scrolling category chips (server component). */
export function CategoryChipRow({ categories, active, brand, className }: { categories: CategoryChip[]; active?: string; brand?: string; className?: string }) {
  return (
    <div className={cn('-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0', className)}>
      <Link
        href={brand ? `/catalogue?brand=${brand}` : '/catalogue'}
        aria-current={!active ? 'true' : undefined}
        className={cn(chip, !active ? 'border-ink bg-ink text-paper' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink')}
      >
        All
      </Link>
      {categories.map((c) => (
        <Link
          key={c.category}
          href={categoryHref(c.category, brand)}
          aria-current={active === c.category ? 'true' : undefined}
          className={cn(chip, active === c.category ? 'border-ink bg-ink text-paper' : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink')}
        >
          {c.category}
        </Link>
      ))}
    </div>
  );
}
