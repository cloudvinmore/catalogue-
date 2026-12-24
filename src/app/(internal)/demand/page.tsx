import type { Metadata } from 'next';
import { Heart, ImageOff, MessageCircle, Phone, SearchX } from 'lucide-react';
import Link from '@/components/app-link';
import { CatalogueSearch } from '@/components/catalogue-search';
import { Badge, BrandMark } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { ScrollRail } from '@/components/ui/scroll-rail';
import { EmptyState } from '@/components/ui/empty-state';
import { OutOfStockTag } from '@/components/ui/out-of-stock-tag';
import { requirePermission } from '@/lib/auth/session';
import { telHref } from '@/lib/complaints/shared';
import { DEMAND_MAX, DEMAND_PAGE, loadDemand, loadFirmPhones, type DemandProduct } from '@/lib/demand';
import { formatDay, istDay } from '@/lib/ist-date';
import { firstBatchSize } from '@/lib/load-more';
import { whatsappLink } from '@/lib/money';
import { FirmFilter } from './firm-filter';

export const metadata: Metadata = { title: 'Saved by dealers' };
export const dynamic = 'force-dynamic';

const saved = (n: number) => `${n} ${n === 1 ? 'dealer' : 'dealers'} saved`;

/** What dealers are saving. No price is read or shown. Owner, managers and salespeople with customer access; the owner and dealer approvers can also call the firm. */
export default async function DemandPage({ searchParams }: { searchParams: Promise<{ firm?: string; q?: string; n?: string }> }) {
  const profile = await requirePermission('manage_customers');
  const params = await searchParams;
  const firmId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(params.firm ?? '') ? params.firm! : null;
  const q = (typeof params.q === 'string' ? params.q : '').slice(0, 60).trim();
  const limit = firstBatchSize(params.n, DEMAND_PAGE, DEMAND_MAX);
  const [demand, phones] = await Promise.all([loadDemand({ firmId, search: q, limit }), loadFirmPhones(profile)]);

  // With one dealer, or nothing saved twice, "most saved" is only the recent list again.
  const top = demand && demand.firms.length > 1 && demand.top.some((p) => p.dealers > 1) ? demand.top : [];
  // Distinct saved products in scope: exact whenever top (< 8) or the full unfiltered rows hold every entry.
  const productCount = !demand
    ? 0
    : demand.top.length < 8
      ? demand.top.length
      : !firmId && !q && demand.rows.length === demand.entries
        ? new Set(demand.rows.map((r) => r.productId)).size
        : null;
  const more = new URLSearchParams({ ...(firmId ? { firm: firmId } : {}), ...(q ? { q } : {}), n: String(Math.min(DEMAND_MAX, limit + DEMAND_PAGE)) });

  return (
    <div className="flex flex-col gap-6 pb-24 lg:pb-10">
      <header className="flex flex-col gap-1">
        <h1 className="page-title">Saved by dealers</h1>
        {demand?.entries ? (
          <p className="text-sm text-muted tabular-nums">
            {demand.entries} {demand.entries === 1 ? 'save' : 'saves'}
            {productCount !== null ? ` of ${productCount} ${productCount === 1 ? 'product' : 'products'}` : ''} from {demand.firms.length}{' '}
            {demand.firms.length === 1 ? 'dealer' : 'dealers'}
          </p>
        ) : null}
      </header>

      {!demand?.entries ? (
        <EmptyState icon={<Heart />} title={demand ? 'No saved products' : 'Not available yet'}>
          {demand ? 'Products saved by your dealers will appear here.' : 'This feature is awaiting a system update. Contact technical support.'}
        </EmptyState>
      ) : (
        <>
          {top.length ? (
          <section aria-labelledby="top-h" className="flex min-w-0 flex-col gap-3">
            <h2 id="top-h" className="font-display text-2xl leading-[1.1]">
              Most saved
            </h2>
            <ScrollRail className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-3 px-4 pt-1 pb-3 md:-mx-8 md:scroll-px-8 md:px-8 lg:mx-0 lg:grid lg:grid-cols-4 lg:overflow-visible lg:px-0">
              {top.map((p) => (
                <li key={p.productId} className="w-40 shrink-0 snap-start sm:w-48 lg:w-auto">
                  <Link href={`/products/${p.productId}`} className="press flex h-full flex-col gap-2 rounded-panel border border-line bg-surface p-2 shadow-contact hover:border-line-strong">
                    <Thumb src={p.thumbUrl} className="aspect-square w-full rounded-card" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5 px-1">
                      <BrandMark brand={p.brand} />
                      <span className="line-clamp-2 text-sm font-semibold break-words">{p.name}</span>
                      <span className="truncate text-xs text-muted" translate="no">
                        {p.code}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 px-1 pb-1">
                      <Badge className="tabular-nums">{saved(p.dealers)}</Badge>
                      <Stock p={p} />
                    </span>
                  </Link>
                </li>
              ))}
            </ScrollRail>
          </section>
          ) : null}

          <section aria-labelledby="recent-h" className="flex min-w-0 flex-col gap-3">
            <h2 id="recent-h" className="font-display text-2xl leading-[1.1]">
              Recently saved
            </h2>
            <div className="grid gap-2 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
              <FirmFilter firms={demand.firms} value={firmId ?? ''} q={q} />
              <CatalogueSearch basePath="/demand" q={q || undefined} keep={{ firm: firmId ?? undefined }} placeholder="Product name or code" label="Search product" />
            </div>
            {demand.rows.length ? (
              <>
                <ul className="flex flex-col divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface shadow-contact">
                  {demand.rows.map((r) => (
                    <li key={`${r.firmId}:${r.productId}`} className="flex flex-col sm:flex-row sm:items-center">
                      <Link href={`/products/${r.productId}`} className="flex min-w-0 flex-1 items-center gap-3 p-3 hover:bg-tint/60 focus-visible:-outline-offset-2">
                        <Thumb src={r.thumbUrl} className="size-16 shrink-0 rounded-field" />
                        <span className="flex min-w-0 flex-1 flex-col gap-1 md:flex-row md:items-center md:justify-between md:gap-4">
                          <span className="flex min-w-0 flex-col gap-0.5">
                            <span className="text-sm font-semibold break-words">{r.name}</span>
                            <span className="text-xs text-muted" translate="no">
                              {r.code}
                            </span>
                            <Stock p={r} />
                          </span>
                          <span className="flex min-w-0 flex-col gap-0.5 md:text-right">
                            <span className="text-sm break-words text-ink-2">
                              {r.firm}
                            </span>
                            <time dateTime={r.savedAt} className="text-xs text-muted tabular-nums">
                              {formatDay(istDay(new Date(r.savedAt)))}
                            </time>
                          </span>
                        </span>
                      </Link>
                      {phones[r.firmId] ? <FirmContact phone={phones[r.firmId]} firm={r.firm} product={r.name} /> : null}
                    </li>
                  ))}
                </ul>
                {demand.matching > demand.rows.length && limit < DEMAND_MAX ? (
                  <Link href={`/demand?${more}`} replace scroll={false} prefetch={false} className={`${buttonVariants({ variant: 'outline' })} self-center`}>
                    Show more
                  </Link>
                ) : null}
                {demand.matching > demand.rows.length && limit >= DEMAND_MAX ? <p className="text-center text-sm text-muted">Showing the latest {DEMAND_MAX}. Filter by dealer to see older ones.</p> : null}
              </>
            ) : (
              <EmptyState
                icon={<SearchX />}
                title="No results match"
                actions={
                  <Link href="/demand" className={buttonVariants({ variant: 'outline' })}>
                    Show all
                  </Link>
                }
              >
                Try another dealer or product.
              </EmptyState>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Thumb({ src, className }: { src: string | null; className: string }) {
  return (
    <span className={`grid place-items-center overflow-hidden bg-tint text-muted ${className}`}>
      {src ? <img src={src} alt="" loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%]" /> : <ImageOff className="size-5" aria-hidden />}
    </span>
  );
}

function FirmContact({ phone, firm, product }: { phone: string; firm: string; product: string }) {
  const cls = buttonVariants({ variant: 'outline' });
  return (
    <span className="flex gap-2 px-3 pb-3 sm:shrink-0 sm:py-3 sm:pl-0">
      <a href={telHref(phone)} aria-label={`Call ${firm}`} className={`${cls} flex-1 sm:flex-none`}>
        <Phone aria-hidden /> Call
      </a>
      <a href={whatsappLink(phone, `Hello, this is INDFURN. You saved ${product} in the Partner portal. Can we help with it?`)} target="_blank" rel="noreferrer" aria-label={`WhatsApp ${firm}`} className={`${cls} flex-1 sm:flex-none`}>
        <MessageCircle aria-hidden /> WhatsApp
      </a>
    </span>
  );
}

function Stock({ p }: { p: DemandProduct }) {
  if (p.hidden) return <Badge className="w-fit">Hidden</Badge>;
  return p.outOfStock ? <OutOfStockTag className="w-fit" /> : null;
}
