import type { Metadata } from 'next';
import Link from '@/components/app-link';
import { redirect } from 'next/navigation';
import { SearchX, Tag } from 'lucide-react';
import { BrandThemeSync } from '@/components/brand-theme-sync';
import { CatalogueGrid } from '@/components/catalogue-grid';
import { CatalogueSearch } from '@/components/catalogue-search';
import { CatalogueToolbar } from '@/components/catalogue-toolbar';
import { CategoryChipRow } from '@/components/category-chips';
import { LetterJumpStrip } from '@/components/letter-jump-strip';
import { PresentButton } from '@/components/present-dialog';
import { PriceModeToggle } from '@/components/price-mode-toggle';
import { PromoStockRefresher } from '@/components/promo-stock-refresher';
import { buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { canAccess, canManagePromotions } from '@/lib/auth/permissions';
import { can } from '@/lib/auth/roles';
import { getCatalogueColours, getCatalogueLetters, getCatalogueListing, getCategoryChips, getViewer, listCatalogue, lockedBrandView, staffSortAccess } from '@/lib/catalogue';
import { BRAND_VIEW_LABEL, CATALOGUE_ALPHA, sortChoices, type CatalogueLetter } from '@/lib/catalogue-shared';
import { CATALOGUE_MAX_FIRST, CATALOGUE_PAGE, firstBatchSize } from '@/lib/load-more';
import { getPromoCatalogueState } from '@/lib/promo';
import { formatPromoWindow, promoCampaignStatus } from '@/lib/promo-shared';

export const metadata: Metadata = { title: 'Promotions' };
export const dynamic = 'force-dynamic';

type Search = { q?: string; cat?: string; show?: string; sort?: string; letter?: string; colour?: string; stock?: string };

/**
 * Standalone Staff Promotions (Clearance / Promo Area) catalogue (`/promotions`).
 * Scoped exclusively to `is_promo = true` — completely separated from `/catalogue` (VESLA / Wonderwud / General).
 * Works seamlessly during an active customer visit so salespeople can quote clearance items without ending the visit.
 * Keeps 0-stock `Sold out` items visible to staff so showroom teams know which physical display pieces to pull from the floor.
 */
export default async function PromotionsPage({ searchParams }: { searchParams: Promise<Search> }) {
  const [sp, viewer, promoState] = await Promise.all([searchParams, getViewer(), getPromoCatalogueState()]);
  if (!viewer) redirect('/login');
  if (!canAccess(viewer.profile, 'view_catalogue')) redirect('/?denied=1');
  if (viewer.present && viewer.present.brand !== 'PROMO') redirect('/catalogue');

  const presenting = viewer.present !== null;
  const promoTitle = promoState.settings.title || BRAND_VIEW_LABEL.PROMO;
  const campaignStatus = promoCampaignStatus(promoState.settings);
  const windowLabel = formatPromoWindow(promoState.settings.starts_at, promoState.settings.ends_at);
  const canManage = !presenting && canManagePromotions(viewer.profile);

  if (!promoState.live || promoState.count === 0) {
    const emptyTitle =
      campaignStatus === 'scheduled'
        ? `${promoTitle} starts soon`
        : campaignStatus === 'paused'
          ? `${promoTitle} is currently off`
          : 'No active promotions right now';
    const emptyBody =
      campaignStatus === 'scheduled' && windowLabel
        ? `${windowLabel}. Browse the main catalogue in the meantime.`
        : 'Clearance models will appear here once active.';
    return (
      <div className="flex flex-col gap-6">
        <BrandThemeSync theme="default" override />
        <header className="-mt-2 md:mt-0">
          <h1 className="page-title">{promoTitle}</h1>
        </header>
        <EmptyState
          icon={<Tag />}
          title={emptyTitle}
          actions={
            <>
              <Link href="/catalogue" className={buttonVariants()}>
                Browse catalogue
              </Link>
              {canManage ? (
                <Link href="/admin/promotions" className={buttonVariants({ variant: 'outline' })}>
                  Manage Promotions &amp; stock
                </Link>
              ) : null}
            </>
          }
        >
          {emptyBody}
        </EmptyState>
      </div>
    );
  }

  const { q, category: cat, sort, letter, colour, inStock, scope } = await getCatalogueListing(viewer, {
    brand: 'promotions',
    q: sp.q,
    category: sp.cat,
    sort: sp.sort,
    letter: sp.letter,
    colour: sp.colour,
    stock: sp.stock,
  });

  const [{ cards, hasMore, total }, categories, availableLetters, colours] = await Promise.all([
    listCatalogue(viewer, {
      view: 'PROMO',
      q,
      category: cat,
      limit: firstBatchSize(sp.show, CATALOGUE_PAGE, CATALOGUE_MAX_FIRST),
      sort,
      letter,
      colour,
      inStock,
      withTotal: true,
    }),
    getCategoryChips('PROMO'),
    sort === 'name' ? getCatalogueLetters(viewer, { view: 'PROMO', q, category: cat, colour, inStock }) : ([] as CatalogueLetter[]),
    getCatalogueColours(viewer, { view: 'PROMO', category: cat }),
  ]);

  const showPriceToggle = Boolean(!presenting && viewer.priced && viewer.priceMode && canAccess(viewer.profile, 'view_dp'));
  const codes = !presenting && !viewer.priced;
  const lockedView = lockedBrandView(viewer);
  const current = { q, cat, sort: sort === 'newest' ? undefined : sort, letter, colour, stock: inStock ? 'in' : undefined };
  const href = (patch: Partial<Search>) => {
    const next = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...current, ...patch })) if (v) next.set(k, String(v));
    const query = next.toString();
    return query ? `/promotions?${query}` : '/promotions';
  };

  const letterSet = new Set(availableLetters);
  const stripLetters: CatalogueLetter[] = letterSet.has('#') || letter === '#' ? [...CATALOGUE_ALPHA, '#'] : [...CATALOGUE_ALPHA];
  const showLetterStrip = sort === 'name' && (availableLetters.length > 0 || Boolean(letter));
  const filtered = Boolean(q || cat || letter || colour || inStock);

  return (
    <div className="flex flex-col gap-4 md:gap-6">
      <BrandThemeSync theme="default" override />
      <PromoStockRefresher />

      <header className="-mt-2 flex items-start justify-between gap-3 md:mt-0 md:items-end md:gap-4">
        <div className="min-w-0">
          <h1 className="page-title">{promoTitle}</h1>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-muted tabular-nums md:mt-2">
            {filtered ? (
              <span>
                {total} {total === 1 ? 'model' : 'models'}
              </span>
            ) : (
              <span>
                {promoState.pieces.toLocaleString('en-IN')} {promoState.pieces === 1 ? 'piece' : 'pieces'} left across {promoState.count}{' '}
                {promoState.count === 1 ? 'model' : 'models'}
              </span>
            )}
            {windowLabel ? (
              <>
                <span aria-hidden className="text-line-strong">
                  ·
                </span>
                <span className="font-medium text-gold-ink">{windowLabel}</span>
              </>
            ) : null}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {!presenting && can(viewer.profile, 'showroom') ? (
            <PresentButton canPresent={canAccess(viewer.profile, 'view_mrp')} pool="PROMO" poolFixed={false} compact />
          ) : null}
          {showPriceToggle && viewer.priceMode ? (
            <PriceModeToggle mode={viewer.priceMode} lockReason={viewer.lockReason} segment={viewer.customer?.segment} />
          ) : null}
        </div>
      </header>

      {/* Active customer visit context: easy return to their locked brand catalogue without ending the visit. */}
      {!presenting && viewer.customer && lockedView && lockedView !== 'PROMO' ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface px-3.5 py-2.5 text-[13px] text-ink-2">
          <span>
            Attending <span className="font-semibold text-ink">{viewer.customer.business_name || viewer.customer.full_name}</span>. Promo pieces can be added straight to their draft.
          </span>
          <Link href="/catalogue" className="hit-44 shrink-0 font-semibold text-primary underline underline-offset-4">
            Back to {BRAND_VIEW_LABEL[lockedView]}
          </Link>
        </div>
      ) : null}

      <CatalogueSearch
        basePath="/promotions"
        q={q}
        keep={{ cat: current.cat, sort: current.sort, colour: current.colour, stock: current.stock }}
        placeholder="Search promotions by name, code or colour…"
        label="Search promotional products"
      />

      <div className="flex flex-col gap-2 md:gap-3">
        {categories.length ? (
          <CategoryChipRow
            layoutId="promo-category-pill"
            active={cat}
            items={[
              { key: '', label: 'All', href: href({ cat: undefined, letter: undefined }) },
              ...categories.map((c) => ({ key: c.category, label: c.category, href: href({ cat: c.category, letter: undefined }) })),
            ]}
          />
        ) : null}
        <CatalogueToolbar
          basePath="/promotions"
          query={current}
          resetKey="show"
          sort={sort}
          sorts={sortChoices(staffSortAccess(viewer))}
          colours={colours}
          colour={colour}
          inStock={inStock}
          brands={null}
          stockLabel="In stock only"
          stockFirst={codes}
        />
        {showLetterStrip ? (
          <LetterJumpStrip
            layoutId="promo-letter"
            active={letter ?? ''}
            items={[
              { key: '', label: 'All', href: href({ letter: undefined, show: undefined }), disabled: false },
              ...stripLetters.map((l) => ({ key: l, label: l, href: href({ letter: l, show: undefined }), disabled: !letterSet.has(l) })),
            ]}
          />
        ) : null}
      </div>

      {cards.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title={
            q
              ? `No promotional items match “${q}”${cat ? ` in ${cat}` : ''}.`
              : colour || inStock
                ? `No ${colour ? `${colour} ` : ''}promotional items${inStock ? ' currently in stock' : ''}.`
                : letter
                  ? `No promotional items starting with “${letter}”.`
                  : 'No matching promotional items'
          }
          actions={
            <Link href="/promotions" className={buttonVariants()}>
              Show all promotions
            </Link>
          }
        >
          Try another filter, or view all promotional models.
        </EmptyState>
      ) : (
        <CatalogueGrid
          key={scope}
          scope={scope}
          basePath="/promotions"
          cards={cards}
          total={total}
          hasMore={hasMore}
          params={{ brandParam: 'promotions', q, category: cat, sort: sp.sort ? sort : undefined, letter, colour, stock: inStock ? 'in' : undefined }}
          showBrand
          showCode={codes}
        />
      )}
    </div>
  );
}
