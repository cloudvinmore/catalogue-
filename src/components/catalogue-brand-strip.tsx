import Link from '@/components/app-link';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { BRAND_VIEW_LABEL, brandsForView, focalPosition } from '@/lib/catalogue-shared';
import type { BrandArt } from '@/lib/catalogue';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';

/**
 * The three brands as pictures, on the unfiltered All brands catalogue only: tap one to see that brand. It stands in for the
 * brand rail and the phone brand menu while it is on screen. A brand with no banner is its mark on a plain tile. The page
 * decides when it shows; it is never rendered while a visit or Present mode locks the catalogue.
 */
export function CatalogueBrandStrip({ art, hrefs }: { art: Partial<Record<Brand, BrandArt>>; hrefs: Record<Brand, string> }) {
  return (
    <nav aria-label="Brands" translate="no" className="grid grid-cols-3 gap-2 md:gap-3">
      {brandsForView('BOTH').map((brand) => {
        const picture = art[brand];
        return (
          <Link
            key={brand}
            href={hrefs[brand]}
            replace
            scroll={false}
            className={cn(
              'press relative isolate flex h-[88px] min-w-0 justify-center overflow-hidden rounded-card md:h-[140px]',
              // A dark tile under a picture keeps the white mark readable if the file fails to load.
              picture ? 'items-end bg-scrim pb-2.5 text-on-scrim md:pb-4' : 'items-center border border-line bg-surface text-ink shadow-contact',
            )}
          >
            {picture ? (
              <>
                {/* A signed Storage link. Low priority: the product photos under it come first. */}
                <picture className="contents">
                  {picture.wideUrl !== picture.url ? <source media="(min-width: 768px)" srcSet={picture.wideUrl} /> : null}
                  <img src={picture.url} alt="" decoding="async" fetchPriority="low" className="absolute inset-0 -z-20 size-full object-cover" style={{ objectPosition: focalPosition(picture) }} />
                </picture>
                <span aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-scrim/75 via-scrim/20 to-transparent" />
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
