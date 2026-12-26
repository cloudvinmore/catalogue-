import Link from '@/components/app-link';
import { Search, SlidersHorizontal } from 'lucide-react';
import { ScrollRail } from '@/components/ui/scroll-rail';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { cn } from '@/lib/utils';

/** The top of a list (Customers, Quotations): search with Filters beside it, then one row of counted pills. Two rows, then content. */

export function ListSearch({ action, value, placeholder, label, autoFocus, hidden, children }: {
  action: (form: FormData) => void | Promise<void>;
  value?: string;
  placeholder: string;
  label: string;
  autoFocus?: boolean;
  hidden?: Record<string, string | undefined>;
  /** The Filters button. */
  children?: React.ReactNode;
}) {
  return (
    <div className="flex items-center gap-2">
      <form action={action} role="search" className="above-mark relative min-w-0 flex-1">
        <Search className="pointer-events-none absolute top-1/2 left-4 size-5 -translate-y-1/2 text-muted" aria-hidden />
        <input
          key={value ?? ''}
          name="q"
          type="search"
          enterKeyHint="search"
          defaultValue={value}
          autoFocus={autoFocus}
          placeholder={placeholder}
          aria-label={label}
          autoComplete="off"
          className="h-12 w-full rounded-full border border-field bg-surface pr-3 pl-11 text-base text-ink transition-[border-color,box-shadow] duration-200 placeholder:text-muted hover:border-ink/30 focus-visible:border-primary focus-visible:shadow-[0_0_0_4px_color-mix(in_srgb,var(--primary)_14%,transparent)] focus-visible:outline-none max-[400px]:placeholder:text-[15px] max-[400px]:placeholder:tracking-[-0.01em]"
        />
        {Object.entries(hidden ?? {}).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
      </form>
      {children}
    </div>
  );
}

/** Filters: a round button on a phone, with its word from 640px. `on` = how many filters are applied. */
export function FilterTrigger({ on, onClick }: { on: number; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-haspopup="dialog"
      aria-label={on ? `Filters, ${on} on` : 'Filters'}
      onClick={onClick}
      className={cn(
        'press-sm relative inline-flex h-12 min-w-12 shrink-0 items-center justify-center gap-2 rounded-full border px-3 text-sm font-medium whitespace-nowrap text-ink transition-colors sm:px-5',
        on ? FILTER_ON : 'border-line-strong bg-surface hover:bg-tint',
      )}
    >
      <SlidersHorizontal className="size-5 sm:size-4" aria-hidden />
      <span className="max-sm:sr-only">Filters</span>
      {on ? <span className="tabular-nums max-sm:absolute max-sm:-top-1 max-sm:-right-1 max-sm:flex max-sm:size-5 max-sm:items-center max-sm:justify-center max-sm:rounded-full max-sm:bg-primary max-sm:text-xs max-sm:text-on-primary">{on}</span> : null}
    </button>
  );
}

export type CountPill = { key: string; label: string; count?: number | null; href: string; on: boolean };

export function CountPills({ label, items, end }: { label: string; items: CountPill[]; /** Sort, at the end of the row. */ end?: React.ReactNode }) {
  return (
    <div className="flex items-center gap-1">
      {/* Bleeds to the screen edge on a phone, but never under the sort button. */}
      <div className={cn('-ml-4 min-w-0 flex-1 md:ml-0', end ? 'mr-0' : '-mr-4 md:mr-0')}>
        <ScrollRail as="div" label={label} className="flex gap-2 px-4 md:px-0">
          {items.map((i) => (
            <Link
              key={i.key}
              href={i.href}
              replace
              scroll={false}
              aria-current={i.on ? 'true' : undefined}
              className={cn('press-sm inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium whitespace-nowrap transition-colors', i.on ? FILTER_ON : 'border-line-strong bg-surface text-ink hover:bg-tint')}
            >
              {i.label}
              {i.count == null ? null : <span className={cn('tabular-nums', i.on ? 'text-ink' : 'text-muted')}>{i.count}</span>}
            </Link>
          ))}
        </ScrollRail>
      </div>
      {end}
    </div>
  );
}

/** Trigger classes of the sort menu that ends the row. */
export const SORT_TRIGGER = 'press-sm inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-medium text-ink-2 hover:bg-tint hover:text-ink';
