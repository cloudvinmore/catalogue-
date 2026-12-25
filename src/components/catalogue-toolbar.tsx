'use client';

import { useRef, useState } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { ArrowDownUp, Check, ChevronDown, Palette, X } from 'lucide-react';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { FloatingDialog } from '@/components/floating-dialog';
import { ActionMenu } from '@/components/ui/action-menu';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { SORT_LABEL, type CatalogueSort, type ColourOption } from '@/lib/catalogue-shared';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { useScrollFade } from '@/lib/use-scroll-fade';
import { cn } from '@/lib/utils';

/** The address's own filters (staff: `brand`, `q`, `cat`, `sort`, `letter`, `colour`, `stock`; the dealer screen the same). */
export type ToolbarQuery = Partial<Record<'brand' | 'q' | 'cat' | 'sort' | 'letter' | 'colour' | 'stock', string>>;

/** One brand choice of the phone brand menu: `value` is the `?brand=` word ('' or view `BOTH` = all of this person's brands). */
export type ToolbarBrand = { value: string; view: string; label: string };

const PILL =
  'press-sm hit-44 inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-[13px] font-medium whitespace-nowrap transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const isAll = (b: ToolbarBrand) => !b.value || b.view === 'BOTH';

const QUIET = 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink';
const ON = FILTER_ON;

/**
 * The catalogue's "ledger line": one quiet row under the category chips, shared by `/catalogue` and `/dealer/catalogue`.
 * Brand (phones only; from 768px the page's brand rail does it), order, colour, Available to order and the search being shown. Every choice is
 * a link or a push to the same address with one filter changed ("Show more" starts again: `resetKey` is dropped), so Back and shared
 * links keep working. What may be chosen comes from the server: `sorts` never holds a price order for a screen without prices.
 * Never carries a price.
 */
export function CatalogueToolbar({
  basePath,
  query,
  resetKey,
  sort,
  sorts,
  colours,
  colour,
  inStock,
  brands,
  brandValue = '',
  showSearch = false,
  stockFirst = false,
  hideStockToggle = false,
  stockLabel = 'Available to order',
}: {
  basePath: string;
  query: ToolbarQuery;
  /** The load-more position parameter of this screen (`show` / `n`), dropped by every change. */
  resetKey: string;
  sort: CatalogueSort;
  sorts: CatalogueSort[];
  colours: ColourOption[];
  colour?: string;
  inStock: boolean;
  /** Phone brand menu; null / one brand = none (a locked or single-brand screen). */
  brands?: ToolbarBrand[] | null;
  brandValue?: string;
  /** Show the active search as a removable chip (the staff screen has no search box of its own). */
  showSearch?: boolean;
  /** Operations look for what can be sent out before anything else. */
  stockFirst?: boolean;
  /** Hide the stock pill when the screen already restricts to in-stock items (e.g. `/dealer/promotions`). */
  hideStockToggle?: boolean;
  /** Custom label for the stock pill (default `"Available to order"`). */
  stockLabel?: string;
}) {
  const router = useRouter();
  const [colourOpen, setColourOpen] = useState(false);
  const rail = useRef<HTMLDivElement>(null);
  useScrollFade(rail);

  const href = (patch: ToolbarQuery) => {
    const next = { ...query, ...patch };
    // The letter strip belongs to A–Z alone.
    if (next.sort !== 'name') delete next.letter;
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(next)) if (v) sp.set(k, v);
    sp.delete(resetKey);
    const s = sp.toString();
    return s ? `${basePath}?${s}` : basePath;
  };
  const sortParam = (s: CatalogueSort) => (s === 'newest' ? '' : s);
  const chosenColour = colour ? (colours.find((c) => c.name.toLowerCase() === colour.toLowerCase()) ?? { name: colour, hex: null, products: 0 }) : null;
  const brand = brands && brands.length > 1 ? (brands.find((b) => b.value === brandValue) ?? brands[0]) : null;

  // Leaves out only what cannot be ordered: ready, limited and made-to-order products all stay, so it never says "In stock".
  // Near the front: the filter people reach for must not sit past the edge of a phone.
  const stockPill = hideStockToggle ? null : (
    <button
      type="button"
      aria-pressed={inStock}
      onClick={() => router.replace(href({ stock: inStock ? undefined : 'in' }), { scroll: false })}
      className={cn(PILL, inStock ? ON : QUIET)}
    >
      {inStock ? <Check aria-hidden className="size-3.5" /> : null}
      {stockLabel}
    </button>
  );

  return (
    <div ref={rail} role="group" aria-label="Sort and filters" className="scroll-fade-x -mx-4 overflow-x-auto px-4 py-0.5 no-scrollbar md:mx-0 md:px-0">
      <div className="flex w-max items-center gap-2">
        {stockFirst ? stockPill : null}
        {brand && brands ? (
          <ActionMenu
            label="Brand"
            className="md:hidden"
            trigger={{
              className: cn(PILL, isAll(brand) ? QUIET : ON),
              content: (
                <>
                  <span translate="no">{!isAll(brand) && hasWordmark(brand.view) ? <BrandWordmark brand={brand.view} height={brand.view === 'WESTLA' ? '10px' : '12px'} decorative /> : isAll(brand) ? 'Brand' : brand.label}</span>
                  <ChevronDown aria-hidden className="size-3.5 opacity-70" />
                </>
              ),
            }}
            items={brands.map((b) => ({
              key: b.value || 'all',
              label: isAll(b) ? 'All brands' : b.label,
              content: !isAll(b) && hasWordmark(b.view) ? <BrandWordmark brand={b.view} height={b.view === 'WESTLA' ? '11px' : '13px'} decorative /> : undefined,
              selected: b.value === brand.value,
              href: href({ brand: b.value || undefined, cat: undefined, colour: undefined, letter: undefined }),
              replace: true,
              scroll: false,
            }))}
          />
        ) : null}

        {stockFirst ? null : stockPill}

        <ActionMenu
          label="Sort"
          trigger={{
            className: cn(PILL, QUIET, 'text-ink'),
            content: (
              <>
                <ArrowDownUp aria-hidden className="size-3.5 text-ink-2" />
                {sort === 'newest' ? `Sort: ${SORT_LABEL.newest}` : SORT_LABEL[sort]}
                <ChevronDown aria-hidden className="size-3.5 opacity-70" />
              </>
            ),
          }}
          items={sorts.map((s) => ({ key: s, label: SORT_LABEL[s], selected: s === sort, href: href({ sort: sortParam(s) || undefined }), replace: true, scroll: false }))}
        />

        {colours.length || chosenColour ? (
          <button type="button" aria-haspopup="dialog" onClick={() => setColourOpen(true)} className={cn(PILL, chosenColour ? ON : QUIET)}>
            {chosenColour ? <ColourSwatch hex={chosenColour.hex} name={chosenColour.name} className="size-3.5 ring-ink/30" /> : <Palette aria-hidden className="size-3.5 text-ink-2" />}
            <span className="max-w-28 truncate">{chosenColour ? chosenColour.name : 'Colour'}</span>
            <ChevronDown aria-hidden className="size-3.5 opacity-70" />
          </button>
        ) : null}

        {showSearch && query.q ? (
          <Link href={href({ q: undefined })} className={cn(PILL, QUIET, 'pr-2.5 text-ink')}>
            <span className="max-w-36 truncate">“{query.q}”</span>
            <X aria-hidden className="size-3.5 text-muted" />
            <span className="sr-only">Clear search</span>
          </Link>
        ) : null}
      </div>

      <FloatingDialog open={colourOpen} onClose={() => setColourOpen(false)} title="Colour" size="md" focusSelector={null}>
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <li>
            <Link
              href={href({ colour: undefined })}
              replace
              scroll={false}
              onClick={() => setColourOpen(false)}
              aria-current={!chosenColour ? 'true' : undefined}
              className={cn('press-sm flex min-h-12 items-center gap-2.5 rounded-field border px-3 text-sm font-medium', !chosenColour ? 'border-primary bg-tint text-ink' : 'border-line bg-surface text-ink-2 hover:border-line-strong')}
            >
              Any colour
            </Link>
          </li>
          {colours.map((c) => {
            const on = chosenColour?.name.toLowerCase() === c.name.toLowerCase();
            return (
              <li key={c.name}>
                <Link
                  href={href({ colour: c.name })}
                  replace
                  scroll={false}
                  onClick={() => setColourOpen(false)}
                  aria-current={on ? 'true' : undefined}
                  className={cn('press-sm flex min-h-12 items-center gap-2.5 rounded-field border px-3 text-sm', on ? 'border-primary bg-tint font-semibold text-ink' : 'border-line bg-surface font-medium text-ink-2 hover:border-line-strong')}
                >
                  <ColourSwatch hex={c.hex} name={c.name} size="chip" />
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  <span className="text-xs text-muted tabular-nums">{c.products}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </FloatingDialog>
    </div>
  );
}
