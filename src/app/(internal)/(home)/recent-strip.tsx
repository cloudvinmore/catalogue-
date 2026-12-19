import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { ProductCard } from '@/components/product-card';
import type { BrandView, CatalogueCard } from '@/lib/catalogue-shared';

/**
 * The latest added or changed products, right under the hero: a swipe strip on phones and tablets, four across from 1024px.
 * The cards come from listCatalogue, so each viewer gets exactly the prices their catalogue shows (none for price-free roles).
 */
export function RecentStrip({ cards, view, shortlist = true, title = 'Recently added and updated' }: { cards: CatalogueCard[]; view: BrandView; /** False for the Team app: no shortlist heart. */ shortlist?: boolean; title?: string }) {
  if (!cards.length) return null;
  return (
    <section aria-labelledby="recent-h" className="flex min-w-0 flex-col gap-3">
      <div className="flex items-end justify-between gap-3">
        <h2 id="recent-h" className="font-display text-2xl font-bold tracking-[-0.03em] text-balance text-ink">
          {title}
        </h2>
        <Link href={view === 'BOTH' ? '/catalogue?sort=newest' : `/catalogue?brand=${view}&sort=newest`} className="inline-flex min-h-11 shrink-0 items-center gap-1 text-sm font-medium text-ink underline-offset-4 hover:underline">
          View all <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      {/* Vertical padding leaves room for the card's hover lift inside the scroller. */}
      <ul className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pt-2 pb-3 no-scrollbar md:-mx-8 md:scroll-px-8 md:px-8 lg:mx-0 lg:grid lg:grid-cols-4 lg:gap-x-6 lg:gap-y-8 lg:overflow-visible lg:px-0">
        {cards.map((c, i) => (
          <li key={c.id} className="stagger-in flex w-[62%] max-w-64 shrink-0 snap-start sm:w-[38%] lg:w-auto lg:max-w-none" style={{ '--i': i } as React.CSSProperties}>
            <ProductCard card={c} eager={i < 2} showBrand={view === 'BOTH'} showRecency shortlist={shortlist} />
          </li>
        ))}
      </ul>
    </section>
  );
}
