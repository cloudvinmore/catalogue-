import type { Metadata } from 'next';
import Link from 'next/link';
import { Search, SearchX } from 'lucide-react';
import { DealerGrid } from '@/components/dealer/dealer-grid';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { LetterJumpStrip } from '@/components/letter-jump-strip';
import { PillLinks } from '@/components/pill-links';
import { RecentlyViewed } from '@/components/recently-viewed';
import { getSessionProfile } from '@/lib/auth/session';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/form';
import { dealerCategories, dealerLetters, dealerListing, listDealerCatalogue } from '@/lib/dealer/catalogue';
import { dealerVisibleIds } from './actions';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { DEALER_MAX_FIRST, DEALER_PAGE, firstBatchSize } from '@/lib/load-more';
import { cn } from '@/lib/utils';
import { CATALOGUE_ALPHA, brandSlug, type CatalogueLetter } from '@/lib/catalogue-shared';
import { BrandWordmark, hasWordmark } from '@/components/brand-wordmark';

export const metadata: Metadata = { title: 'Catalogue' };

type Params = { brand?: string; q?: string; cat?: string; sort?: string; letter?: string; n?: string };

export default async function DealerCataloguePage({ searchParams }: { searchParams: Promise<Params> }) {
  const [params, viewer] = await Promise.all([searchParams, getDealerViewer()]);
  if (!viewer) return null;
  const brands = DEALER_BRANDS.filter((b) => viewer.visibleBrands.includes(b.value));
  const { brand, q, category: cat, sort, letter, scope } = dealerListing(viewer, { brand: params.brand, q: params.q, category: params.cat, sort: params.sort, letter: params.letter });
  // `?n=` is what an earlier "Show more" reached: a reload draws that far.
  const limit = firstBatchSize(params.n, DEALER_PAGE, DEALER_MAX_FIRST);

  const [{ cards, hasMore, total }, categories, profile, availableLetters] = await Promise.all([
    listDealerCatalogue(viewer, { brand, q, category: cat || undefined, sort, letter, limit, withTotal: true }),
    dealerCategories(brand),
    getSessionProfile(),
    sort === 'name' ? dealerLetters({ brand, q, category: cat || undefined }) : ([] as CatalogueLetter[]),
  ]);

  const href = (next: Params) => {
    const merged = { brand: brand ? brandSlug(brand) : '', q, cat, sort: sort === 'name' ? 'name' : '', letter: letter ?? '', ...next };
    const query = new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1])).toString();
    return query ? `/dealer/catalogue?${query}` : '/dealer/catalogue';
  };
  const letterSet = new Set(availableLetters);
  const stripLetters: CatalogueLetter[] = letterSet.has('#') || letter === '#' ? [...CATALOGUE_ALPHA, '#'] : [...CATALOGUE_ALPHA];
  const showLetterStrip = sort === 'name' && (availableLetters.length > 0 || Boolean(letter));
  const pill = (on: boolean) =>
    cn('press-sm inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap', on ? 'bg-primary text-on-primary' : 'border border-line bg-surface text-ink hover:border-line-strong');

  return (
    <div className="flex flex-col gap-5">
      <DealerWatermark viewer={viewer} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        {/* A brand picked: its official wordmark is the title; screen readers hear "VESLA catalogue". */}
        <h1 className="page-title" translate="no">
          {brand && hasWordmark(brand) ? (
            <>
              <BrandWordmark brand={brand} decorative className={brand === 'WESTLA' ? 'py-1.5 [--wm-h:28px] md:py-2 md:[--wm-h:40px]' : 'py-1 [--wm-h:34px] md:[--wm-h:48px]'} />
              <span className="sr-only">{DEALER_BRANDS.find((b) => b.value === brand)?.label} catalogue</span>
            </>
          ) : brand === 'GENERAL' ? (
            <>
              <span className="face-general">General</span>
              <span className="sr-only"> catalogue</span>
            </>
          ) : (
            'Catalogue'
          )}
        </h1>
        {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
      </header>

      <form action="/dealer/catalogue" role="search" className="flex gap-2">
        {brand ? <input type="hidden" name="brand" value={brandSlug(brand)} /> : null}
        {sort === 'name' ? <input type="hidden" name="sort" value="name" /> : null}
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input key={q} type="search" name="q" defaultValue={q} maxLength={60} placeholder="Name, code or colour…" aria-label="Search products" autoComplete="off" className="pl-10" />
        </div>
        <Button type="submit">Search</Button>
      </form>

      {brands.length > 1 ? (
        <nav aria-label="Brand" className="-m-1 flex gap-2 overflow-x-auto p-1 no-scrollbar">
          <Link href={href({ brand: '', cat: '', letter: '', n: '' })} aria-current={brand ? undefined : 'true'} className={pill(!brand)}>
            All
          </Link>
          {brands.map((b) => (
            <Link key={b.value} href={href({ brand: brandSlug(b.value), cat: '', letter: '', n: '' })} aria-current={brand === b.value ? 'true' : undefined} aria-label={b.label} className={pill(brand === b.value)} translate="no">
              {hasWordmark(b.value) ? <BrandWordmark brand={b.value} height={b.value === 'WESTLA' ? '11px' : '13px'} decorative /> : b.label}
            </Link>
          ))}
        </nav>
      ) : null}

      {categories.length ? (
        <nav aria-label="Category" className="-m-1 flex gap-2 overflow-x-auto p-1 no-scrollbar">
          {categories.map((c) => (
            <Link key={c} href={href({ cat: cat === c ? '' : c, letter: '', n: '' })} aria-current={cat === c ? 'true' : undefined} className={pill(cat === c)}>
              {c}
            </Link>
          ))}
        </nav>
      ) : null}

      <div className="flex flex-col gap-3">
        <PillLinks
          variant="segmented"
          label="Order of products"
          layoutId="dealer-catalogue-sort"
          current={sort}
          items={[
            { key: 'newest', label: 'Recent', href: href({ sort: '', letter: '', n: '' }) },
            { key: 'name', label: 'A–Z', href: href({ sort: 'name', n: '' }) },
          ]}
        />
        {showLetterStrip ? (
          <LetterJumpStrip
            layoutId="dealer-catalogue-letter"
            active={letter ?? ''}
            items={[
              { key: '', label: 'All', href: href({ letter: '', n: '' }), disabled: false },
              ...stripLetters.map((l) => ({ key: l, label: l, href: href({ letter: l, n: '' }), disabled: !letterSet.has(l) })),
            ]}
          />
        ) : null}
      </div>

      {profile && !q && !cat && !letter ? (
        <RecentlyViewed
          userId={profile.id}
          scope="dealer"
          brands={brands.map((b) => b.value).filter((b) => !brand || b === brand)}
          photos={Object.fromEntries(cards.flatMap((c) => (c.heroUrl ? [[c.id, c.heroUrl]] : [])))}
          refs={Object.fromEntries(cards.map((c) => [c.id, c.ref]))}
          verify={dealerVisibleIds}
        />
      ) : null}

      {cards.length ? (
        <DealerGrid
          key={scope}
          scope={scope}
          cards={cards}
          total={total}
          hasMore={hasMore}
          params={{ brand: brand ?? undefined, q: q || undefined, category: cat || undefined, sort: sort === 'name' ? 'name' : undefined, letter }}
          showBrand={!brand && brands.length > 1}
        />
      ) : (
        <EmptyState
          icon={<SearchX />}
          title={q ? `No products match “${q}”` : letter ? `No products starting with “${letter}”` : 'No products here yet'}
          actions={
            letter && !q ? (
              <Link href={href({ letter: '', n: '' })} className={buttonVariants({ variant: 'outline' })}>
                Show all letters
              </Link>
            ) : q || cat || brand ? (
              <Link href="/dealer/catalogue" className={buttonVariants({ variant: 'outline' })}>
                Show all products
              </Link>
            ) : null
          }
        >
          {q || cat || letter ? 'Try another filter, or clear the selection.' : 'Your salesperson can tell you when designs are open to your firm.'}
        </EmptyState>
      )}
    </div>
  );
}
