import type { Metadata } from 'next';
import Link from 'next/link';
import { Search, SearchX } from 'lucide-react';
import { DEALER_GRID, DealerProductCard } from '@/components/dealer/dealer-card';
import { PriceToggle } from '@/components/dealer/price-toggle';
import { DealerWatermark } from '@/components/dealer/watermark';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Input } from '@/components/ui/form';
import { dealerCategories, listDealerCatalogue } from '@/lib/dealer/catalogue';
import { DEALER_BRANDS } from '@/lib/dealer/shared';
import { getDealerViewer } from '@/lib/dealer/viewer';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Catalogue' };

const STEP = 24;
const MAX = 240;
type Params = { brand?: string; q?: string; cat?: string; n?: string };

export default async function DealerCataloguePage({ searchParams }: { searchParams: Promise<Params> }) {
  const [params, viewer] = await Promise.all([searchParams, getDealerViewer()]);
  if (!viewer) return null;
  const brands = DEALER_BRANDS.filter((b) => viewer.context.org.allowed_brands.includes(b.value));
  const brand = brands.find((b) => b.value === params.brand)?.value ?? null;
  const q = (typeof params.q === 'string' ? params.q : '').slice(0, 60).trim();
  const cat = (typeof params.cat === 'string' ? params.cat : '').slice(0, 60);
  const limit = Math.min(MAX, Math.max(STEP, Math.floor(Number(params.n)) || STEP));

  const [{ cards, hasMore }, categories] = await Promise.all([listDealerCatalogue(viewer, { brand, q, category: cat || undefined, limit }), dealerCategories(brand)]);

  const href = (next: Params) => {
    const merged = { brand: brand ?? '', q, cat, ...next };
    const query = new URLSearchParams(Object.entries(merged).filter((e): e is [string, string] => !!e[1])).toString();
    return query ? `/dealer/catalogue?${query}` : '/dealer/catalogue';
  };
  const pill = (on: boolean) =>
    cn('press-sm inline-flex min-h-11 shrink-0 items-center rounded-full px-4 text-sm font-medium whitespace-nowrap', on ? 'bg-primary text-on-primary' : 'border border-line bg-surface text-ink hover:border-line-strong');

  return (
    <div className="flex flex-col gap-5">
      <DealerWatermark viewer={viewer} />
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className="page-title">Catalogue</h1>
        {viewer.hasPrices ? <PriceToggle hidden={viewer.hidden} /> : null}
      </header>

      <form action="/dealer/catalogue" role="search" className="flex gap-2">
        {brand ? <input type="hidden" name="brand" value={brand} /> : null}
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input key={q} type="search" name="q" defaultValue={q} maxLength={60} placeholder="Name, code or colour…" aria-label="Search products" autoComplete="off" className="pl-10" />
        </div>
        <Button type="submit">Search</Button>
      </form>

      {brands.length > 1 ? (
        <nav aria-label="Brand" className="-m-1 flex gap-2 overflow-x-auto p-1 no-scrollbar">
          <Link href={href({ brand: '', cat: '', n: '' })} aria-current={brand ? undefined : 'true'} className={pill(!brand)}>
            All
          </Link>
          {brands.map((b) => (
            <Link key={b.value} href={href({ brand: b.value, cat: '', n: '' })} aria-current={brand === b.value ? 'true' : undefined} className={pill(brand === b.value)} translate="no">
              {b.label}
            </Link>
          ))}
        </nav>
      ) : null}

      {categories.length ? (
        <nav aria-label="Category" className="-m-1 flex gap-2 overflow-x-auto p-1 no-scrollbar">
          {categories.map((c) => (
            <Link key={c} href={href({ cat: cat === c ? '' : c, n: '' })} aria-current={cat === c ? 'true' : undefined} className={pill(cat === c)}>
              {c}
            </Link>
          ))}
        </nav>
      ) : null}

      {cards.length ? (
        <div className={DEALER_GRID}>
          {cards.map((card, i) => (
            <DealerProductCard key={card.id} card={card} eager={i < 4} showBrand={!brand && brands.length > 1} />
          ))}
        </div>
      ) : (
        <EmptyState
          icon={<SearchX />}
          title={q ? `No products match “${q}”` : 'No products here yet'}
          actions={
            q || cat || brand ? (
              <Link href="/dealer/catalogue" className={buttonVariants({ variant: 'outline' })}>
                Show all products
              </Link>
            ) : null
          }
        >
          {q || cat ? 'Try another word, or clear the filters.' : 'Your salesperson can tell you when designs are open to your firm.'}
        </EmptyState>
      )}

      {hasMore && limit < MAX ? (
        <Link href={href({ n: String(limit + STEP) })} scroll={false} className={cn(buttonVariants({ variant: 'outline' }), 'self-center')}>
          Show more
        </Link>
      ) : null}
    </div>
  );
}
