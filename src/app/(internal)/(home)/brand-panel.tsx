'use client';

import { useRef, useState } from 'react';
import { loadHeroSlides } from '@/app/(internal)/actions';
import { BrandLockBadge } from '@/components/brand-lock-badge';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { HomeHero, pictureOnThisScreen } from '@/components/home-hero';
import type { HeroSlide } from '@/lib/catalogue';
import { BRAND_VIEW_LABEL, type BrandView } from '@/lib/catalogue-shared';
import { runSafeAction } from '@/lib/net-action';
import { cn } from '@/lib/utils';

const BASE_CHOICES: BrandView[] = ['BOTH', 'WESTLA', 'WONDERWOOD'];

/** Waits (at most 1.5 s) until a deck's first picture can be drawn, so the change of collection never shows an empty frame. */
async function firstPictureReady(slides: HeroSlide[]): Promise<void> {
  const src = slides[0] ? pictureOnThisScreen(slides[0]) : null;
  if (!src) return;
  const img = new Image();
  img.src = src;
  await Promise.race([img.decode().catch(() => undefined), new Promise((done) => window.setTimeout(done, 1500))]);
}

/**
 * Staff Home's banner: one picture card showing one collection, with a single quiet line ABOVE it, so it reads as this picture's own choice and never as a filter for New arrivals below. That line is the only thing that
 * changes collection (a swipe on the picture moves between its own pictures, never to another brand). Other pools load on demand
 * when tapped so Home only signs the visible deck initially: the tapped name is marked at once, and the picture on screen stays until
 * the new one is ready (or says so when it could not be loaded). While a customer is being attended to it shows that customer's
 * catalogue alone, with the lock note in place of the selector.
 */
export function BrandPanel({
  initialView = 'BOTH',
  slidesByView: initialSlides,
  delayMs: initialDelay,
  locked,
  showPromo = false,
  promoTitle,
}: {
  initialView?: BrandView;
  slidesByView: Partial<Record<BrandView, HeroSlide[]>>;
  delayMs?: number;
  locked: boolean;
  showPromo?: boolean;
  promoTitle?: string;
}) {
  const choices: BrandView[] = showPromo ? [...BASE_CHOICES, 'PROMO'] : BASE_CHOICES;
  const [chosen, setChosen] = useState<BrandView>(initialView);
  const [cache, setCache] = useState<Partial<Record<BrandView, HeroSlide[]>>>(initialSlides);
  const [delayMs, setDelayMs] = useState(initialDelay);
  const [waiting, setWaiting] = useState<BrandView | null>(null);
  const [failed, setFailed] = useState<BrandView | null>(null);
  const loading = useRef<Set<BrandView>>(new Set());
  /** The last name tapped: an answer that arrives after another tap is kept, but does not change the picture. */
  const asked = useRef<BrandView>(initialView);
  // What the server sent with this render comes first: Home renders again when a customer is attended to, with their catalogue's deck.
  const deckOf = (v: BrandView) => initialSlides[v] ?? cache[v];
  const view = locked || !deckOf(chosen) ? initialView : chosen;
  const marked = waiting ?? view;

  const pick = async (next: BrandView) => {
    asked.current = next;
    setFailed(null);
    if (deckOf(next)) {
      setWaiting(null);
      setChosen(next);
      return;
    }
    setWaiting(next);
    if (loading.current.has(next)) return;
    loading.current.add(next);
    const res = await runSafeAction(() => loadHeroSlides(next));
    if (res.ok) await firstPictureReady(res.data.slides);
    loading.current.delete(next);
    if (res.ok) {
      setCache((prev) => ({ ...prev, [next]: res.data.slides }));
      setDelayMs(res.data.delayMs);
    }
    if (asked.current !== next) return;
    setWaiting(null);
    if (res.ok) setChosen(next);
    else setFailed(next);
  };

  const caption = locked ? (
    <BrandLockBadge brand={view} />
  ) : (
    <div role="group" aria-label="Collection shown" className="no-scrollbar -mx-1 flex min-w-0 items-center gap-2 overflow-x-auto sm:gap-4">
      {choices.map((v) => {
        const active = v === marked;
        const label = v === 'PROMO' ? (promoTitle || BRAND_VIEW_LABEL.PROMO) : BRAND_VIEW_LABEL[v];
        return (
          <button
            key={v}
            type="button"
            aria-pressed={active}
            aria-label={label}
            aria-busy={waiting === v || undefined}
            onClick={() => void pick(v)}
            className={cn(
              'relative flex h-11 min-w-11 shrink-0 items-center gap-1.5 px-1.5 text-[13px] font-medium whitespace-nowrap transition-colors focus-visible:rounded-tag focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary',
              active ? 'text-ink' : 'text-muted hover:text-ink',
            )}
          >
            {v === 'PROMO' ? <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-brand-promo" /> : null}
            {hasWordmark(v) ? <BrandWordmark brand={v} className={v === 'WESTLA' ? '[--wm-h:10px]' : '[--wm-h:13px]'} decorative /> : label}
            <span aria-hidden className={cn('absolute inset-x-1.5 bottom-2 h-px bg-ink transition-opacity duration-300 motion-reduce:transition-none', waiting === v ? 'animate-pulse opacity-60 motion-reduce:animate-none' : active ? 'opacity-60' : 'opacity-0')} />
          </button>
        );
      })}
    </div>
  );

  // Attending a customer: `/catalogue` is already theirs, so no brand goes in the address.
  return (
    <div>
      <HomeHero view={view} slides={deckOf(view) ?? []} delayMs={delayMs} headingAs="h2" caption={caption} captionAbove={!locked} ctaHref={locked ? '/catalogue' : undefined} />
      {/* Always in the page, so a screen reader hears it when the words arrive. */}
      <p role="status" className={cn('px-1 text-sm text-muted', failed && !locked && 'mt-2')}>
        {failed && !locked ? `Unable to load the ${BRAND_VIEW_LABEL[failed]} pictures. Tap ${BRAND_VIEW_LABEL[failed]} to try again.` : null}
      </p>
    </div>
  );
}
