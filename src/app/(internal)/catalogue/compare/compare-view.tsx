'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, BookOpen, ImageOff, Plus, Scale, Trash2, X } from 'lucide-react';
import { BrandBadge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/empty-state';
import { useShortlist } from '@/components/shortlist';
import type { CompareProduct } from '@/lib/catalogue-shared';
import { MAX_COMPARE } from '@/lib/shortlist-storage';
import { formatINR, gstBasisLabel } from '@/lib/money';
import { SPEC_FIELDS, shownSpecRows, specLabel, specRows as productSpecRows } from '@/lib/specs';
import { cn } from '@/lib/utils';

export function CompareView({
  products,
  urlIds,
  priced,
}: {
  products: CompareProduct[];
  urlIds: string[];
  priced: boolean;
}) {
  const router = useRouter();
  const tray = useShortlist();

  // If navigated cleanly to /catalogue/compare without ?ids=, hydrate from sessionStorage.
  useEffect(() => {
    if (!tray) return;
    if (urlIds.length === 0 && tray.items.length > 0) {
      router.replace(`/catalogue/compare?ids=${tray.items.slice(0, MAX_COMPARE).map((i) => i.id).join(',')}`);
    }
  }, [urlIds.length, tray, router]);

  function removeOne(id: string) {
    tray?.remove(id);
    const next = urlIds.filter((x) => x !== id);
    router.replace(next.length ? `/catalogue/compare?ids=${next.join(',')}` : '/catalogue/compare');
  }

  function clearAll() {
    // Only the products on this screen: the rest of the shortlist stays.
    for (const id of urlIds) tray?.remove(id);
    router.replace('/catalogue/compare');
  }

  if (products.length === 0) {
    return (
      <EmptyState
        icon={<Scale />}
        title="No products selected to compare"
        actions={
          <Link href="/catalogue" className={buttonVariants()}>
            <ArrowLeft aria-hidden /> Browse catalogue
          </Link>
        }
      >
        Add 2 or 3 products to your <span className="font-semibold text-ink">shortlist</span> in the catalogue to see their photos, finishes, dimensions, and specifications side-by-side.
      </EmptyState>
    );
  }

  // Build aligned specification rows: core SPEC_FIELDS first, then any custom detail keys sorted A–Z.
  const structuredKeys = new Set<string>(SPEC_FIELDS.map((f) => f.key));
  // Read each product the way its own page does, so the stock defaults and older keys show the same here.
  // A product still being written up shows only its availability, never the stock warranty / manufacturer lines (QA P1-11).
  const rowsFor = (p: (typeof products)[number]) => (p.detailed ? productSpecRows(p.specs) : shownSpecRows(p.specs).rows);
  const shown = new Map(products.map((p) => [p.id, new Map(rowsFor(p).map((r) => [r.key, r.value]))]));
  const extraKeys = [...new Set(products.flatMap((p) => [...shown.get(p.id)!.keys()].filter((k) => !structuredKeys.has(k))))].sort((a, b) =>
    specLabel(a).localeCompare(specLabel(b), 'en', { sensitivity: 'base' }),
  );
  const specRows: { key: string; label: string }[] = [
    ...SPEC_FIELDS.map((f) => ({ key: f.key, label: f.label })),
    ...extraKeys.map((k) => ({ key: k, label: specLabel(k) })),
    // A detail none of the compared products records gets no row at all.
  ].filter((row) => products.some((p) => shown.get(p.id)?.has(row.key)));

  const colCount = products.length;
  const gridCols = colCount === 1 ? 'min-w-[260px]' : colCount === 2 ? 'min-w-[540px]' : 'min-w-[780px]';

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <Link href="/catalogue" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
            <Plus className="size-3.5" aria-hidden />
            {products.length < 3 ? 'Add product' : 'Back to catalogue'}
          </Link>
          <Link
            href={`/catalogue/lookbook?ids=${products.map((p) => p.id).join(',')}`}
            className={buttonVariants({ variant: 'outline', size: 'sm' })}
          >
            <BookOpen className="size-3.5" aria-hidden /> Share Lookbook PDF
          </Link>
          <Button type="button" variant="ghost" size="sm" onClick={clearAll} className="text-muted hover:text-danger">
            <Trash2 className="size-3.5" aria-hidden /> Clear
          </Button>
        </div>
        {products.length === 1 ? (
          <p className="text-xs text-muted">Pick 1 or 2 more products from the catalogue for side-by-side comparison.</p>
        ) : null}
      </div>

      <div className="overflow-x-auto rounded-card border border-line bg-surface">
        <table className={cn('w-full border-collapse text-sm', gridCols)}>
          <thead>
            <tr className="border-b border-line align-top">
              <th scope="col" className="w-36 bg-tint/40 p-4 text-left text-xs font-semibold text-muted sm:w-44">
                Product
              </th>
              {products.map((p) => (
                <th key={p.id} scope="col" className="w-[260px] border-l border-line p-4 text-left font-normal">
                  <div className="flex flex-col gap-3">
                    <div className="flex items-start justify-between gap-2">
                      <BrandBadge brand={p.brand} subBrand={p.sub_brand} />
                      <button
                        type="button"
                        onClick={() => removeOne(p.id)}
                        aria-label={`Remove ${p.name} from compare`}
                        className="press-sm -my-1.5 flex size-11 shrink-0 items-center justify-center rounded-full border border-line bg-paper text-muted transition-colors hover:border-danger hover:text-danger"
                      >
                        <X className="size-3.5" aria-hidden />
                      </button>
                    </div>
                    <Link href={`/products/${p.id}`} className="group block aspect-square overflow-hidden rounded-panel bg-tint ring-1 ring-black/10 ring-inset">
                      {p.heroUrl ? (
                        <img
                          src={p.heroUrl}
                          alt={p.name}
                          className="size-full object-cover object-[50%_82%] transition-transform duration-300 group-hover:scale-[1.04]"
                        />
                      ) : (
                        <span className="flex size-full items-center justify-center text-muted">
                          <ImageOff className="size-6" aria-hidden />
                        </span>
                      )}
                    </Link>
                    <div>
                      <Link href={`/products/${p.id}`} className="line-clamp-2 font-display text-base leading-snug font-bold text-ink hover:text-primary hover:underline">
                        {p.name}
                      </Link>
                      <p className="mt-1 text-xs text-muted tabular-nums" translate="no">
                        {p.sku_code}
                      </p>
                    </div>
                  </div>
                </th>
              ))}
            </tr>
          </thead>

          <tbody className="divide-y divide-line">
            {priced ? (
              <tr>
                <th scope="row" className="bg-tint/40 px-4 py-3.5 text-left align-top text-xs font-semibold text-muted">
                  Price
                </th>
                {products.map((p) => {
                  const pr = p.price;
                  return (
                    <td key={p.id} className="border-l border-line px-4 py-3.5 align-top tabular-nums">
                      {pr ? (
                        <div className="flex flex-col gap-0.5">
                          <span className="text-base font-bold text-ink">{formatINR(pr.dp ?? pr.mrp, { whole: true })}</span>
                          {pr.dp != null ? (
                            <span className="text-xs text-muted">MRP {formatINR(pr.mrp, { whole: true })}</span>
                          ) : (
                            <span className="text-[11px] font-medium text-muted">MRP</span>
                          )}
                          {p.gst_rate != null ? <span className="text-[11px] text-muted">{gstBasisLabel(pr.dp == null, p.gst_rate)}</span> : null}
                        </div>
                      ) : (
                        <span className="text-muted">—</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ) : null}

            <tr>
              <th scope="row" className="bg-tint/40 px-4 py-3.5 text-left align-top text-xs font-semibold text-muted">
                Colours
              </th>
              {products.map((p) => (
                <td key={p.id} className="border-l border-line px-4 py-3.5 align-top">
                  {p.swatches.length ? (
                    <div className="flex flex-wrap gap-1.5">
                      {p.swatches.map((s, i) => (
                        <span key={`${s.name}-${i}`} className="inline-flex items-center gap-1.5 rounded-full border border-line bg-paper px-2.5 py-0.5 text-xs text-ink">
                          <span className="size-2.5 shrink-0 rounded-full ring-1 ring-ink/20" style={{ background: s.hex ?? 'var(--tint)' }} aria-hidden />
                          {s.name}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-muted">—</span>
                  )}
                </td>
              ))}
            </tr>

            <tr>
              <th scope="row" className="bg-tint/40 px-4 py-3.5 text-left align-top text-xs font-semibold text-muted">
                Category
              </th>
              {products.map((p) => (
                <td key={p.id} className="border-l border-line px-4 py-3.5 align-top text-ink-2">
                  {p.categories.length ? p.categories.join(', ') : '—'}
                </td>
              ))}
            </tr>

            <tr>
              <th scope="row" className="bg-tint/40 px-4 py-3.5 text-left align-top text-xs font-semibold text-muted">
                Set size
              </th>
              {products.map((p) => (
                <td key={p.id} className="border-l border-line px-4 py-3.5 align-top text-ink-2 tabular-nums">
                  {p.pieces_per_set > 1 ? `${p.pieces_per_set} pieces per set` : '1 piece'}
                </td>
              ))}
            </tr>

            {specRows.map((row) => (
              <tr key={row.key}>
                <th scope="row" className="bg-tint/40 px-4 py-3.5 text-left align-top text-xs font-semibold text-muted">
                  {row.label}
                </th>
                {products.map((p) => {
                  const val = shown.get(p.id)?.get(row.key);
                  return (
                    <td key={p.id} className="border-l border-line px-4 py-3.5 align-top break-words text-ink-2">
                      {val || <span className="text-muted">—</span>}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
