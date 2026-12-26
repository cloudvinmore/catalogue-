import Link from '@/components/app-link';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { BRAND_VIEW_LABEL, brandsForView, focalPosition } from '@/lib/catalogue-shared';
import type { BrandArt } from '@/lib/catalogue';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * The three regular brand collections (VESLA, Wonderwud, General) as pictures, on the unfiltered All brands catalogue only.
 * Promotions is rendered as a completely separate entry outside this 3-brand chooser. Never rendered while locked.
 */
export function CatalogueBrandStrip({
  art,
  hrefs,
  className,
}: {
  art: Partial<Record<Brand, BrandArt>>;
  hrefs: Record<Brand, string>;
  className?: string;
}) {
  return (
    <nav aria-label="Brands" translate="no" className={cn('grid grid-cols-3 gap-2 md:gap-3', className)}>
      {brandsForView('BOTH').map((brand) => {
        const picture = art[brand];
        return (
          <Link
            key={brand}
            href={hrefs[brand]}
            replace
            scroll={false}
            className={cn(
              'press relative isolate flex h-[60px] min-w-0 justify-center overflow-hidden rounded-card md:h-24',
              // A dark tile under a picture keeps the white mark readable if the file fails to load.
              picture ? 'items-end bg-scrim pb-2.5 text-on-scrim md:pb-3.5' : 'items-center border border-line bg-surface text-ink shadow-contact',
            )}
          >
            {picture ? (
              <>
                {/* A signed Storage link. Low priority: the product photos under it come first. */}
                <picture className="contents">
                  {picture.wideUrl !== picture.url ? <source media="(min-width: 768px)" srcSet={picture.wideUrl} /> : null}
                  <img src={picture.url} alt="" decoding="async" fetchPriority="low" className="absolute inset-0 -z-20 size-full object-cover" style={{ objectPosition: focalPosition(picture) }} />
                </picture>
                {/* General is typed, not drawn, and its pictures are the lightest: it needs a firmer veil to read as well as the two marks. */}
                <span aria-hidden className={cn('absolute inset-0 -z-10 bg-linear-to-t to-transparent', brand === 'GENERAL' ? 'from-scrim/90 via-scrim/50' : 'from-scrim/80 via-scrim/30')} />
              </>
            ) : null}
            {hasWordmark(brand) ? (
              <BrandWordmark brand={brand} className={brand === 'WESTLA' ? '[--wm-h:12px] md:[--wm-h:20px]' : '[--wm-h:13px] md:[--wm-h:22px]'} />
            ) : (
              <span className="face-general text-[17px] leading-none font-bold md:text-2xl">{BRAND_VIEW_LABEL[brand]}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
