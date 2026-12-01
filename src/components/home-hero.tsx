import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { BRAND_DISPLAY, BRAND_VIEW_HERO, type BrandView } from '@/lib/catalogue-shared';
import { brandDot } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';

/** Which brands the typographic panel names when there is no photo. The pool "All brands" lists all three. */
const PANEL_BRANDS: Record<BrandView, Brand[]> = {
  WESTLA: ['WESTLA'],
  WONDERWOOD: ['WONDERWOOD'],
  GENERAL: ['GENERAL'],
  BOTH: ['WESTLA', 'WONDERWOOD', 'GENERAL'],
};

/** VESLA is set as a wide-tracked capital wordmark; Wonderwud and General keep their own spelling in the display face. */
function BrandName({ brand, size }: { brand: Brand; size: 'hero' | 'list' }) {
  const name = BRAND_DISPLAY[brand].name;
  if (brand === 'WESTLA') {
    return <span className={cn('wordmark pl-[0.32em]', size === 'hero' ? 'text-[48px] md:text-[56px] xl:text-[68px]' : 'text-[26px] md:text-[30px]')}>{name}</span>;
  }
  return (
    <span className={cn('font-display font-medium tracking-[-0.01em]', size === 'hero' ? 'text-[56px] md:text-[64px] xl:text-[76px]' : 'text-[32px] md:text-[36px]')}>{name}</span>
  );
}

/**
 * The one editorial moment on Home. Full-bleed on phones (photo above the copy), a framed two-column panel from tablets up.
 * The signature is the inset hairline mat, like a mounted print: it frames the owner's photo, or, with no photo, a typographic
 * panel that names the brand(s), so there is never a broken or empty image. Colours come from the active theme tokens.
 */
export function HomeHero({ view, imageUrl, href }: { view: BrandView; imageUrl: string | null; href: string }) {
  const copy = BRAND_VIEW_HERO[view];
  const panel = PANEL_BRANDS[view];
  const single = panel.length === 1;
  return (
    <section
      aria-labelledby="hero-h"
      className="-mx-4 overflow-hidden border-y border-line bg-surface md:mx-0 md:grid md:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] md:rounded-3xl md:border"
    >
      <div className="relative aspect-[4/3] overflow-hidden bg-tint md:order-2 md:aspect-auto md:min-h-[26rem] xl:min-h-[30rem]">
        {imageUrl ? (
          <>
            <img src={imageUrl} alt="" width={1600} height={1000} loading="eager" decoding="async" fetchPriority="high" className="absolute inset-0 size-full object-cover" />
            <span className="pointer-events-none absolute inset-3 rounded-2xl border border-white/55 md:inset-5" aria-hidden />
          </>
        ) : (
          <div className="absolute inset-0 flex items-center justify-center p-8 text-primary" aria-hidden translate="no">
            <span className="pointer-events-none absolute inset-3 rounded-2xl border border-primary/25 md:inset-5" />
            <span className="pointer-events-none absolute inset-[18px] rounded-[13px] border border-primary/10 md:inset-[26px]" />
            {single ? (
              <BrandName brand={panel[0]} size="hero" />
            ) : (
              <ul className="flex flex-col items-center gap-2 md:gap-3">
                {panel.map((b) => (
                  <li key={b} className="flex items-center gap-3 leading-tight">
                    <span className={cn('size-2 rounded-full', brandDot[b])} />
                    <BrandName brand={b} size="list" />
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col items-start justify-center gap-6 px-5 py-8 md:order-1 md:gap-7 md:p-10 xl:p-12">
        {/* With a photo the tag names the brand; without one the panel beside it already does. */}
        {imageUrl ? (
          <span translate="no" className="micro inline-flex items-center gap-2 text-ink-2">
            {single ? <span className={cn('size-1.5 rounded-full', brandDot[panel[0]])} aria-hidden /> : null}
            {copy.badge}
          </span>
        ) : null}
        <div className="flex flex-col gap-3">
          <h2 id="hero-h" className="max-w-[14ch] font-display text-[42px] leading-[0.98] font-medium tracking-[-0.02em] text-balance md:text-[50px] xl:text-[60px]">
            {copy.headline}
          </h2>
          {copy.tagline ? <p className="text-[15px] text-muted">{copy.tagline}</p> : null}
        </div>
        <Link href={href} className={cn(buttonVariants({ size: 'lg' }), 'group w-full sm:w-auto')}>
          Explore collection <ArrowRight aria-hidden className="transition-transform duration-200 group-hover:translate-x-0.5" />
        </Link>
      </div>
    </section>
  );
}
