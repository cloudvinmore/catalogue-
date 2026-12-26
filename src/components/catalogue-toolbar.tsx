'use client';

import { useOptimistic, useRef, useState, useTransition } from 'react';
import Link from '@/components/app-link';
import { useRouter } from 'next/navigation';
import { ArrowDownUp, Check, ChevronDown, Palette, SlidersHorizontal, X } from 'lucide-react';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { CategoryChipRow, type CategoryChipItem } from '@/components/category-chips';
import { ColourPicker } from '@/components/colour-picker';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { ActionMenu } from '@/components/ui/action-menu';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { SORT_LABEL, type CatalogueSort, type ColourOption } from '@/lib/catalogue-shared';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { Switch } from '@/components/ui/switch';
import { colourLabel } from '@/lib/color-presets';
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
 * Categories, order and filters of a catalogue, shared by `/catalogue`, `/promotions` and their dealer screens. Below 1024px it is ONE
 * row: Filter (order, availability, colour in one dialog) in front of a rail with whatever is switched on, then the categories.
 * From 1024px the categories have their own row and the filters stand open under it. Every choice changes one filter of the same
 * address ("Show more" starts again: `resetKey` is dropped), so Back and shared links keep working. What may be chosen comes from the server: `sorts` never holds a price order for a screen without prices.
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
  hideStockToggle = false,
  stockLabel = 'Available to order',
  categories,
  promo,
  total,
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
  /** Hide the stock pill when the screen already restricts to in-stock items (e.g. `/dealer/promotions`). */
  hideStockToggle?: boolean;
  /** Custom label for the stock pill (default `"Available to order"`). */
  stockLabel?: string;
  /** The category pills; `layoutId` names their gliding fill. */
  categories?: { items: CategoryChipItem[]; active?: string; layoutId?: string } | null;
  /** The way into Promotions, for phones (from 768px the page places it). */
  promo?: React.ReactNode;
  /** Products shown now, for the dialog's button. */
  total: number;
}) {
  const router = useRouter();
  const [colourOpen, setColourOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [pending, start] = useTransition();
  // The dialog stays open while the page behind it updates, so a tap shows at once and two quick taps both count.
  const [shown, setShown] = useOptimistic({ sort, colour, inStock });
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
  const apply = (patch: Partial<typeof shown>) => {
    const next = { ...shown, ...patch };
    start(() => {
      setShown(next);
      router.replace(href({ sort: sortParam(next.sort) || undefined, colour: next.colour, stock: next.inStock ? 'in' : undefined }), { scroll: false });
    });
  };
  const filtersOn = (sort === 'newest' ? 0 : 1) + (colour ? 1 : 0) + (inStock && !hideStockToggle ? 1 : 0);
  const chosenColour = colour ? (colours.find((c) => c.name.toLowerCase() === colour.toLowerCase()) ?? { name: colour, hex: null, products: 0 }) : null;
  const brand = brands && brands.length > 1 ? (brands.find((b) => b.value === brandValue) ?? brands[0]) : null;

  // Leaves out only what cannot be ordered: ready, limited and made-to-order products all stay, so it never says "In stock".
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

  const brandMenu =
    brand && brands ? (
          <ActionMenu
            label="Brand"
            className="shrink-0 md:hidden"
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
    ) : null;

  const searchChip =
    showSearch && query.q ? (
      <Link href={href({ q: undefined })} replace scroll={false} className={cn(PILL, QUIET, 'pr-2.5 text-ink')}>
        <span className="max-w-36 truncate">“{query.q}”</span>
        <X aria-hidden className="size-3.5 text-muted" />
        <span className="sr-only">Clear search</span>
      </Link>
    ) : null;

  return (
    <div className="flex min-w-0 flex-col lg:gap-3">
      <div className={cn('flex min-w-0 items-center gap-2', !categories?.items.length && 'lg:hidden')}>
        <button type="button" aria-haspopup="dialog" aria-label={filtersOn ? `Filter, ${filtersOn} on` : 'Filter'} onClick={() => setFilterOpen(true)} className={cn(PILL, 'lg:hidden', filtersOn ? ON : 'border-line-strong bg-surface text-ink')}>
          <SlidersHorizontal aria-hidden className="size-4" />
          Filter
          {filtersOn ? <span className="tabular-nums">{filtersOn}</span> : null}
        </button>
        <CategoryChipRow
          items={categories?.items ?? []}
          active={categories?.active}
          layoutId={categories?.layoutId}
          className="flex-1 max-lg:ml-0 max-lg:pl-1"
          before={
            <div className="flex shrink-0 items-center gap-2 empty:hidden lg:hidden">
              {searchChip}
              {brandMenu}
              {promo}
              {chosenColour ? (
                <Link href={href({ colour: undefined })} replace scroll={false} className={cn(PILL, ON, 'pr-2.5')}>
                  <ColourSwatch hex={chosenColour.hex} name={chosenColour.name} className="size-3.5 ring-ink/30" />
                  {colourLabel(chosenColour.name)}
                  <X aria-hidden className="size-3.5 text-ink-2" />
                  <span className="sr-only">Clear colour</span>
                </Link>
              ) : null}
              {inStock && !hideStockToggle ? (
                <Link href={href({ stock: undefined })} replace scroll={false} className={cn(PILL, ON, 'pr-2.5')}>
                  {stockLabel}
                  <X aria-hidden className="size-3.5 text-ink-2" />
                  <span className="sr-only">Clear</span>
                </Link>
              ) : null}
            </div>
          }
        />
      </div>

    <div ref={rail} role="group" aria-label="Sort and filters" className="scroll-fade-x hidden overflow-x-auto py-0.5 no-scrollbar lg:block">
      <div className="flex w-max items-center gap-2">
        {stockPill}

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
            <span className="max-w-40 truncate">{chosenColour ? colourLabel(chosenColour.name) : 'Colour'}</span>
            <ChevronDown aria-hidden className="size-3.5 opacity-70" />
          </button>
        ) : null}

        {searchChip}
      </div>
    </div>

      <FloatingDialog open={colourOpen} onClose={() => setColourOpen(false)} title="Colour" size="lg" focusSelector={null}>
        <ColourPicker
          colours={colours}
          value={shown.colour}
          onPick={(name) => {
            setColourOpen(false);
            apply({ colour: name });
          }}
        />
      </FloatingDialog>

      <FloatingDialog
        open={filterOpen}
        onClose={() => setFilterOpen(false)}
        title="Filter"
        size="lg"
        mobileFullScreen
        focusSelector={null}
        bodyClassName="gap-7"
        footer={
          <DialogActions>
            {filtersOn ? (
              <Button type="button" variant="outline" onClick={() => apply({ sort: 'newest', colour: undefined, inStock: false })}>
                Clear all
              </Button>
            ) : null}
            <Button type="button" aria-busy={pending || undefined} onClick={() => setFilterOpen(false)}>
              {pending ? 'Updating…' : `Show ${total} ${total === 1 ? 'product' : 'products'}`}
            </Button>
          </DialogActions>
        }
      >
        <fieldset className="flex flex-col gap-2.5">
          <legend className="mb-2.5 text-[15px] font-semibold text-ink">Sort by</legend>
          <div className="flex flex-wrap gap-2">
            {sorts.map((s) => (
              <button key={s} type="button" aria-pressed={shown.sort === s} onClick={() => apply({ sort: s })} className={cn(PILL, 'h-11', shown.sort === s ? ON : QUIET)}>
                {SORT_LABEL[s]}
              </button>
            ))}
          </div>
        </fieldset>
        {hideStockToggle ? null : (
          <label className="flex min-h-11 items-center justify-between gap-4 text-[15px] font-semibold text-ink">
            {stockLabel}
            <Switch checked={shown.inStock} onCheckedChange={(next) => apply({ inStock: next })} aria-label={stockLabel} />
          </label>
        )}
        {colours.length || chosenColour ? (
          <section aria-labelledby="filter-colour" className="flex flex-col gap-3">
            <h3 id="filter-colour" className="text-[15px] font-semibold text-ink">
              Colour
            </h3>
            <ColourPicker colours={colours} value={shown.colour} onPick={(name) => apply({ colour: name })} />
          </section>
        ) : null}
      </FloatingDialog>
    </div>
  );
}
