import Link from '@/components/app-link';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';
import { BRAND_VIEW_LABEL, brandsForView, focalPosition } from '@/lib/catalogue-shared';
import type { BrandArt } from '@/lib/catalogue';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';

export type PromoStripTile = { href: string; count: number; title?: string; art?: BrandArt };

/**
 * The brand collections as pictures, on the unfiltered All brands catalogue only: tap one to see that collection.
 * When Promotions is live, a 4th editorial tile sits beside VESLA, Wonderwud and General. Never rendered while locked.
 */
export function CatalogueBrandStrip({
  art,
  hrefs,
  promo,
}: {
  art: Partial<Record<Brand, BrandArt>>;
  hrefs: Record<Brand, string>;
  promo?: PromoStripTile | null;
}) {
  return (
    <nav aria-label="Collections" translate="no" className={cn('grid gap-2 md:gap-3', promo ? 'grid-cols-2 md:grid-cols-4' : 'grid-cols-3')}>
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
      {promo ? (
        <Link
          href={promo.href}
          replace
          scroll={false}
          className={cn(
            'press relative isolate flex h-[88px] min-w-0 flex-col justify-center overflow-hidden rounded-card px-3 text-center md:h-[140px]',
            promo.art
              ? 'items-center justify-end bg-scrim pb-2.5 text-on-scrim md:pb-4'
              : 'items-center border border-gold/40 bg-gold-soft/55 text-ink shadow-contact hover:border-gold/65',
          )}
        >
          {promo.art ? (
            <>
              <picture className="contents">
                {promo.art.wideUrl !== promo.art.url ? <source media="(min-width: 768px)" srcSet={promo.art.wideUrl} /> : null}
                <img src={promo.art.url} alt="" decoding="async" fetchPriority="low" className="absolute inset-0 -z-20 size-full object-cover" style={{ objectPosition: focalPosition(promo.art) }} />
              </picture>
              <span aria-hidden className="absolute inset-0 -z-10 bg-linear-to-t from-scrim/75 via-scrim/20 to-transparent" />
            </>
          ) : null}
          <span className="font-display text-[17px] leading-none md:text-[23px]">{promo.title || BRAND_VIEW_LABEL.PROMO}</span>
          <span className={cn('mt-1 text-[11px] font-medium tabular-nums md:text-xs', promo.art ? 'text-on-scrim/85' : 'text-gold-ink')}>
            {promo.count} {promo.count === 1 ? 'model' : 'models'}
          </span>
        </Link>
      ) : null}
    </nav>
  );
}
