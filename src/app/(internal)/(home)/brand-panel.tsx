'use client';

import { useState } from 'react';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { HomeHero } from '@/components/home-hero';
import type { HeroSlide } from '@/lib/catalogue';
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

const CHOICES: BrandView[] = ['BOTH', 'WESTLA', 'WONDERWOOD'];

/**
 * Staff Home's banner: one picture card showing one collection, with a single quiet line ABOVE it, so it reads as this picture's own choice and never as a filter for New arrivals below. That line is the only thing that
 * changes collection (a swipe on the picture moves between its own pictures, never to another brand). While a customer is being
 * attended to it shows that customer's catalogue alone, with the lock note in place of the selector.
 */
export function BrandPanel({
  initialView = 'BOTH',
  slidesByView,
  delayMs,
  locked,
}: {
  initialView?: BrandView;
  slidesByView: Partial<Record<BrandView, HeroSlide[]>>;
  delayMs?: number;
  locked: boolean;
}) {
  const [chosen, setChosen] = useState<BrandView>('BOTH');
  const view = locked ? initialView : chosen;

  const caption = locked ? (
    <BrandLockBadge brand={view} />
  ) : (
    <div role="group" aria-label="Collection shown" className="-mx-1 flex min-w-0 items-center gap-2 sm:gap-4">
      {CHOICES.map((v) => {
        const active = v === view;
        const label = BRAND_VIEW_LABEL[v];
        return (
          <button
            key={v}
            type="button"
            aria-pressed={active}
            aria-label={label}
            onClick={() => setChosen(v)}
            className={cn(
              'relative flex h-11 min-w-11 items-center px-1.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:rounded-tag focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary',
              active ? 'text-ink' : 'text-muted hover:text-ink',
            )}
          >
            {hasWordmark(v) ? <BrandWordmark brand={v} className={v === 'WESTLA' ? '[--wm-h:10px]' : '[--wm-h:13px]'} decorative /> : label}
            <span aria-hidden className={cn('absolute inset-x-1.5 bottom-2 h-px bg-ink transition-opacity duration-300 motion-reduce:transition-none', active ? 'opacity-60' : 'opacity-0')} />
          </button>
        );
      })}
    </div>
  );

  // Attending a customer: `/catalogue` is already theirs, so no brand goes in the address.
  return <HomeHero view={view} slides={slidesByView[view] ?? []} delayMs={delayMs} headingAs="h2" caption={caption} captionAbove={!locked} ctaHref={locked ? '/catalogue' : undefined} />;
}
