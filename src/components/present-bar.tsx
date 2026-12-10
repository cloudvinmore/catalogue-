import { BackButton } from '@/components/back-button';
import { ExitPresent, PresentExpiryGuard } from '@/components/exit-present';
import { GlobalSearch } from '@/components/global-search';
import { BrandMark } from '@/components/top-bar-mark';
import { themeForView, type BrandView, type CategoryChip } from '@/lib/catalogue-shared';
import type { PresentPrices } from '@/lib/present-shared';

/**
 * The only chrome of a presented screen: on a product, Back to the catalogue; the locked brand's mark, a quiet "Presenting · MRP" note, a search limited to that
 * brand's pool, and Exit (password). No dock, customer strip, price switch, shortlist, codes or account menu. Under 640px the note
 * shortens to "MRP" (and says nothing when no prices are shown) so Wonderwud, search and Exit all fit at 375px.
 */
export function PresentBar({ brand, prices, categories, expiresAt }: { brand: BrandView; prices: PresentPrices; categories: CategoryChip[]; expiresAt: number }) {
  return (
    <header className="glass sticky top-0 z-30 border-b border-line/70">
      <div className="mx-auto flex h-14 w-full max-w-[1440px] items-center justify-between gap-2 px-4 sm:gap-3 md:px-8 lg:px-12">
        <div className="flex min-w-0 flex-1 items-center">
          <BackButton present />
          <div className="flex min-w-0 items-center gap-2 sm:gap-4">
            <div className="present-mark min-w-0 overflow-hidden">
              <BrandMark theme={themeForView(brand)} locked />
            </div>
            <p className="shrink-0 text-xs font-medium text-ink-2 sm:border-l sm:border-line sm:pl-4">
              <span className="sr-only">{prices === 'mrp' ? 'Presenting with MRP' : 'Presenting without prices'}</span>
              <span aria-hidden>
                {prices === 'mrp' ? (
                  <>
                    <span className="hidden sm:inline">Presenting · </span>MRP
                  </>
                ) : (
                  <span className="hidden sm:inline">Presenting</span>
                )}
              </span>
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <GlobalSearch categories={categories} present />
          <ExitPresent />
        </div>
      </div>
      <PresentExpiryGuard expiresAt={expiresAt} />
    </header>
  );
}
