'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { SlidersHorizontal } from 'lucide-react';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type BrandOption = { view: string; label: string };

const option = 'press-sm hit-44 inline-flex h-11 items-center justify-center rounded-full border px-4 text-sm whitespace-nowrap transition-colors duration-200';

/**
 * Phone-only secondary filters (brand, order) behind one 44px "Filter" button with a small count. Categories stay a one-tap
 * chip row on the page. Nothing changes until Apply; Reset puts the sheet back to All brands / Recent. The state lives in the URL
 * like every other catalogue filter (`router.push`), so Back and shared links keep working. Never carries a price.
 */
export function CatalogueFilterSheet({
  brands,
  brand,
  sort,
  q,
  cat,
  activeCount,
}: {
  /** null while a visit or Present mode locks the brand: the sheet then offers the order only. */
  brands: BrandOption[] | null;
  brand: string;
  sort: 'newest' | 'name';
  q?: string;
  cat?: string;
  activeCount: number;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [nextBrand, setNextBrand] = useState(brand);
  const [nextSort, setNextSort] = useState(sort);

  const reopen = () => {
    setNextBrand(brand);
    setNextSort(sort);
    setOpen(true);
  };
  const apply = () => {
    const p = new URLSearchParams();
    if (brands) p.set('brand', nextBrand);
    if (q) p.set('q', q);
    if (cat) p.set('cat', cat);
    if (nextSort === 'name') p.set('sort', 'name');
    setOpen(false);
    router.push(`/catalogue?${p.toString()}`);
  };

  return (
    <>
      <button
        type="button"
        onClick={reopen}
        aria-haspopup="dialog"
        className="press-sm hit-44 inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink shadow-contact transition-colors hover:border-line-strong"
      >
        <SlidersHorizontal className="size-4 text-muted" strokeWidth={1.5} aria-hidden />
        Filter
        {activeCount > 0 ? (
          <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 py-0.5 text-[11px] leading-none font-semibold text-on-primary tabular-nums">{activeCount}</span>
        ) : null}
      </button>
      <Sheet
        open={open}
        onClose={() => setOpen(false)}
        title="Filter"
        focusField={false}
        footer={
          <div className="flex gap-2">
            <Button
              variant="ghost"
              size="lg"
              className="flex-1"
              onClick={() => {
                setNextBrand('BOTH');
                setNextSort('newest');
              }}
            >
              Reset
            </Button>
            <Button size="lg" className="flex-[2]" onClick={apply}>
              Apply
            </Button>
          </div>
        }
      >
        {brands ? (
          <fieldset className="flex flex-col gap-2.5">
            <legend className="micro mb-2.5 text-muted">Brand</legend>
            <div className="flex flex-wrap gap-2" translate="no">
              {brands.map((b) => {
                const on = nextBrand === b.view;
                return (
                  <button
                    key={b.view}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setNextBrand(b.view)}
                    className={cn(option, on ? 'border-transparent bg-primary font-semibold text-on-primary' : 'border-line bg-surface font-medium text-ink-2 hover:border-line-strong')}
                  >
                    {hasWordmark(b.view) ? <BrandWordmark brand={b.view} height={b.view === 'WESTLA' ? '11px' : '13px'} /> : b.label}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ) : null}
        <fieldset className="flex flex-col gap-2.5">
          <legend className="micro mb-2.5 text-muted">Order</legend>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ['newest', 'Recent'],
                ['name', 'A–Z'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={nextSort === key}
                onClick={() => setNextSort(key)}
                className={cn(option, nextSort === key ? 'border-transparent bg-primary font-semibold text-on-primary' : 'border-line bg-surface font-medium text-ink-2 hover:border-line-strong')}
              >
                {label}
              </button>
            ))}
          </div>
        </fieldset>
      </Sheet>
    </>
  );
}
