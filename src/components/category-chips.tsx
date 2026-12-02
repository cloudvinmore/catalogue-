import Link from 'next/link';
import type { CategoryChip } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

/** `brand` keeps an explicitly chosen catalogue (?brand=) while the category changes. */
export const categoryHref = (c: string, brand?: string) => `/catalogue?${brand ? `brand=${brand}&` : ''}cat=${encodeURIComponent(c)}`;

const chip = 'shrink-0 whitespace-nowrap rounded-full border px-4 py-1.5 text-xs transition-colors duration-200';

/** Harmonious horizontal category pills matching the active brand theme and Light/Dark mode. */
export function CategoryChipRow({ categories, active, brand, className }: { categories: CategoryChip[]; active?: string; brand?: string; className?: string }) {
  return (
    <div className={cn('-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 no-scrollbar md:mx-0 md:flex-wrap md:overflow-visible md:px-0', className)}>
      <Link
        href={brand ? `/catalogue?brand=${brand}` : '/catalogue'}
        aria-current={!active ? 'true' : undefined}
        className={cn(
          chip,
          !active
            ? 'border-primary bg-primary font-semibold text-on-primary ring-1 ring-gold/40'
            : 'border-line bg-surface font-medium text-ink-2 hover:border-gold/50 hover:bg-tint hover:text-ink',
        )}
      >
        All
      </Link>
      {categories.map((c) => (
        <Link
          key={c.category}
          href={categoryHref(c.category, brand)}
          aria-current={active === c.category ? 'true' : undefined}
          className={cn(
            chip,
            active === c.category
              ? 'border-primary bg-primary font-semibold text-on-primary ring-1 ring-gold/40'
              : 'border-line bg-surface font-medium text-ink-2 hover:border-gold/50 hover:bg-tint hover:text-ink',
          )}
        >
          {c.category}
        </Link>
      ))}
    </div>
  );
}
