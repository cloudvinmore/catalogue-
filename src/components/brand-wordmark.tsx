import { BRAND_DISPLAY } from '@/lib/catalogue-shared';
import { cn } from '@/lib/utils';

export type WordmarkBrand = 'WESTLA' | 'WONDERWOOD';

/** The official artwork's own proportions (public/brands/*-white.png). */
export const WORDMARK_RATIO: Record<WordmarkBrand, number> = { WESTLA: 644 / 116, WONDERWOOD: 1010 / 175 };

export const hasWordmark = (brand: string): brand is WordmarkBrand => brand === 'WESTLA' || brand === 'WONDERWOOD';

/**
 * The official VESLA / Wonderwud wordmark, drawn from the transparent PNG as a CSS mask filled with `currentColor`, so one file
 * is ink on light surfaces and white on dark ones (`text-ink`, `text-on-primary`, `text-on-scrim`). Sized by its HEIGHT:
 * `height` (any CSS length) or a `[--wm-h:…]` class (responsive: `[--wm-h:16px] sm:[--wm-h:28px]`); the width is computed from
 * the artwork's ratio, never `auto`, so it cannot collapse to 0 inside a flex or inline parent. Not decorative = the name is
 * there for screen readers and search (`sr-only`). General, All brands and INDFURN stay text.
 */
export function BrandWordmark({
  brand,
  height,
  align = 'left',
  decorative = false,
  className,
}: {
  brand: WordmarkBrand;
  height?: string;
  align?: 'left' | 'center';
  decorative?: boolean;
  className?: string;
}) {
  return (
    <span translate="no" className={cn('inline-flex shrink-0 items-center', className)} style={height ? ({ '--wm-h': height } as React.CSSProperties) : undefined}>
      <span aria-hidden className={cn('brand-wordmark', brand === 'WESTLA' ? 'brand-wordmark-vesla' : 'brand-wordmark-wonderwud', align === 'center' && 'brand-wordmark-center')} />
      {decorative ? null : <span className="sr-only">{BRAND_DISPLAY[brand].name}</span>}
    </span>
  );
}
