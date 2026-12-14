'use client';

import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import Link from '@/components/app-link';
import { useSearchParams } from 'next/navigation';
import { ImageOff, SearchX } from 'lucide-react';
import { Pills } from '@/components/filter-pills';
import { StatusDot } from '@/components/ledger';
import { SearchField } from '@/components/search-field';
import { BrandBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { Select } from '@/components/ui/form';
import { formatBrandLabel, parseBrand } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';
import { matchesWords, searchWords } from '@/lib/search-normalize';
import { BRANDS } from '@/lib/types';
import { cn } from '@/lib/utils';
import type { ProductListRow } from './product-list-rows';

const PAGE = 40;

const BRAND_OPTIONS = ['All', ...BRANDS.map(formatBrandLabel)];

const STATUSES = [
  { slug: 'all', label: 'All', test: () => true },
  { slug: 'published', label: 'Published', test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && p.is_active },
  { slug: 'pending-photos', label: 'Pending photos', test: (p: ProductListRow) => p.publish_status === 'PENDING_MEDIA' },
  { slug: 'awaiting-approval', label: 'Awaiting approval', test: (p: ProductListRow) => p.publish_status === 'PENDING_APPROVAL' },
  { slug: 'changes-requested', label: 'Changes requested', test: (p: ProductListRow) => p.publish_status === 'CHANGES_REQUESTED' },
  { slug: 'pending-pricing', label: 'Pending pricing', test: (p: ProductListRow) => p.publish_status === 'PENDING_PRICING' },
  { slug: 'rejected', label: 'Rejected', test: (p: ProductListRow) => p.publish_status === 'REJECTED' },
  { slug: 'missing-photos', label: 'Missing photos', test: (p: ProductListRow) => p.colours === 0 || p.uncovered > 0 },
  // Waiting products are saved switched off; "Inactive" means a live one that somebody hid.
  { slug: 'inactive', label: 'Inactive', test: (p: ProductListRow) => p.publish_status === 'PUBLISHED' && !p.is_active },
] as const;
type Status = (typeof STATUSES)[number];
type StatusSlug = Status['slug'];

/**
 * The product list with its search and filters. Everything happens on the rows already loaded, so there is no reload; the
 * filters are mirrored into the address so that coming back from a product keeps them. `full` = manage_products.
 */
export function ProductsManagerView({ rows, full }: { rows: ProductListRow[]; full: boolean }) {
  const params = useSearchParams();
  const [q, setQ] = useState(() => params.get('q') ?? '');
  const [brand, setBrand] = useState(() => {
    const asked = parseBrand(params.get('brand'));
    return asked ? formatBrandLabel(asked) : 'All';
  });
  const [category, setCategory] = useState(() => params.get('category') ?? '');
  const [status, setStatus] = useState<StatusSlug>(() => STATUSES.find((s) => s.slug === params.get('status'))?.slug ?? 'all');
  const [limit, setLimit] = useState(PAGE);

  useEffect(() => {
    // Debounced: Safari refuses rapid history writes.
    const timer = setTimeout(() => {
      const next = new URLSearchParams();
      if (q.trim()) next.set('q', q.trim());
      const stored = parseBrand(brand);
      if (stored) next.set('brand', stored);
      if (category) next.set('category', category);
      if (status !== 'all') next.set('status', status);
      const search = next.size ? `?${next}` : '';
      if (search !== window.location.search) window.history.replaceState(null, '', `${window.location.pathname}${search}`);
    }, 300);
    return () => clearTimeout(timer);
  }, [q, brand, category, status]);

  const categories = useMemo(() => [...new Set(rows.flatMap((p) => p.categories))].sort((a, b) => a.localeCompare(b)), [rows]);
  const inCategory = categories.includes(category) ? category : '';

  // Typing stays ahead of the list.
  const deferredQ = useDeferredValue(q);
  const { shown, brandCounts, statusCounts } = useMemo(() => {
    const words = searchWords(deferredQ);
    const stored = parseBrand(brand);
    const current = STATUSES.find((s) => s.slug === status) ?? STATUSES[0];
    const found = rows.filter((p) => matchesWords(p.key, words) && (!inCategory || p.categories.includes(inCategory)));
    // Each pill row counts what tapping it would show.
    const ofStatus = found.filter(current.test);
    const ofBrand = found.filter((p) => !stored || p.brand === stored);
    return {
      shown: ofBrand.filter(current.test),
      brandCounts: Object.fromEntries(BRAND_OPTIONS.map((b) => [b, ofStatus.filter((p) => b === 'All' || formatBrandLabel(p.brand) === b).length])),
      statusCounts: Object.fromEntries(STATUSES.map((s) => [s.label, ofBrand.filter(s.test).length])),
    };
  }, [rows, deferredQ, brand, inCategory, status]);

  // A pill stays while it has products at all, or is part of this person's job.
  const relevant: StatusSlug[] = full ? ['all', 'published', 'awaiting-approval', 'pending-photos'] : ['all', 'published', 'awaiting-approval', 'pending-photos', 'missing-photos'];
  const statusOptions = STATUSES.filter((s) => s.slug === status || relevant.includes(s.slug) || rows.some(s.test)).map((s) => s.label);
  const statusLabel = (STATUSES.find((s) => s.slug === status) ?? STATUSES[0]).label;

  const filtered = !!q.trim() || brand !== 'All' || !!inCategory || status !== 'all';
  const showGaps = status === 'missing-photos' || status === 'pending-photos';

  /** Any change of search or filter starts again from the first page. */
  function apply<T>(set: (value: T) => void, value: T) {
    set(value);
    setLimit(PAGE);
  }

  function reset() {
    setQ('');
    setBrand('All');
    setCategory('');
    setStatus('all');
    setLimit(PAGE);
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <div className="flex flex-col gap-2">
        <div className="flex flex-col gap-2 sm:flex-row">
          <SearchField
            name="product-search"
            label="Search products by name, SKU, colour or category"
            placeholder="Name, SKU, colour or category…"
            className="sm:max-w-md sm:flex-1"
            value={q}
            onChange={(v) => apply(setQ, v)}
          />
          <Select aria-label="Category" className="sm:w-60" value={inCategory} onChange={(e) => apply(setCategory, e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>
        <Pills label="Brand" value={brand} options={BRAND_OPTIONS} counts={brandCounts} onChange={(v) => apply(setBrand, v)} />
        <Pills
          label="Status"
          value={statusLabel}
          options={statusOptions}
          counts={statusCounts}
          onChange={(label) => apply(setStatus, STATUSES.find((s) => s.label === label)?.slug ?? 'all')}
        />
      </div>

      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-4">
        <p role="status" className="text-sm text-muted tabular-nums">
          Showing {shown.length} of {rows.length} {rows.length === 1 ? 'product' : 'products'}
        </p>
        {filtered ? (
          <button type="button" onClick={reset} className="hit-44 text-sm font-semibold text-primary underline underline-offset-4 hover:text-primary-hover">
            Reset filters
          </button>
        ) : null}
      </div>

      {shown.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title="No products match"
          actions={<Button onClick={reset}>Clear search &amp; filters</Button>}
        >
          Search by name, SKU, colour or category.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
          {shown.slice(0, limit).map((p) => {
            const waiting = p.publish_status !== 'PUBLISHED';
            return (
              <li key={p.id} className="[contain-intrinsic-size:auto_92px] [content-visibility:auto]">
                <Link href={waiting ? `/pending/products/${p.id}` : `/admin/products/${p.id}`} className="flex items-center gap-3 p-3 hover:bg-paper focus-visible:-outline-offset-2">
                  <span className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-paper">
                    {p.hero ? <img src={p.hero} alt="" loading="lazy" className="size-full object-cover" /> : <ImageOff className="size-5 text-muted" aria-label="No photo" />}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate font-semibold">{p.name}</span>
                      <BrandBadge brand={p.brand} subBrand={p.sub_brand} />
                      {waiting ? (
                        <StatusDot dot={PUBLISH_DOT[p.publish_status]}>{PUBLISH_LABEL[p.publish_status]}</StatusDot>
                      ) : !p.is_active ? (
                        <span className="text-xs text-danger">Hidden</span>
                      ) : null}
                    </span>
                    <span className="block text-sm break-words text-muted">
                      {p.sku_code} · {p.categories.join(', ')}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1">
                      {p.swatches?.slice(0, 8).map((v) => (
                        <span key={v.id} title={v.color_name} className="size-3.5 rounded-full border border-line" style={{ background: v.color_hex ?? 'var(--tint)' }} />
                      ))}
                      <span className={cn('text-xs text-muted', p.swatches?.length && 'ml-1')}>
                        {p.colours} {p.colours === 1 ? 'colour' : 'colours'}
                        {showGaps && p.uncovered ? ` · ${p.uncovered} without photos` : ''}
                      </span>
                    </span>
                  </span>
                  {p.prices ? (
                    <span className="hidden shrink-0 text-right text-sm tabular-nums sm:block">
                      <span className="block">DP {formatINR(p.prices.dp, { whole: true })}</span>
                      <span className="block text-muted">MRP {formatINR(p.prices.mrp, { whole: true })}</span>
                    </span>
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      )}

      {shown.length > limit ? (
        <div className="flex flex-col items-center gap-2">
          <Button variant="outline" onClick={() => setLimit((n) => n + PAGE)}>
            Load {Math.min(PAGE, shown.length - limit)} more
          </Button>
          <p className="text-xs text-muted tabular-nums">
            {limit} of {shown.length} on screen
          </p>
        </div>
      ) : null}
    </div>
  );
}
