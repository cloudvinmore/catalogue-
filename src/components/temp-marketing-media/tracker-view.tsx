'use client';

import { useDeferredValue, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Camera, ImagePlus, Info, RotateCcw, SearchX } from 'lucide-react';
import { Pills } from '@/components/filter-pills';
import { showFlash } from '@/components/flash';
import { SearchField } from '@/components/search-field';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { Switch } from '@/components/ui/switch';
import { runSafeAction } from '@/lib/net-action';
import { matchesWords, searchWords } from '@/lib/search-normalize';
import { setTempMediaFlag } from '@/lib/temp-marketing-media/actions';
import type { TempMediaFlag, TempMediaProductRow } from '@/lib/temp-marketing-media/types';
import { cn } from '@/lib/utils';

const TempPhotoEditorSheet = dynamic(
  () => import('./photo-editor-sheet').then((m) => m.TempPhotoEditorSheet),
  { ssr: false },
);

const PAGE_SIZE = 40;
const FILTER_OPTIONS = ['All', 'Photo pending', 'Details pending', 'Done'] as const;
type FilterOption = (typeof FILTER_OPTIONS)[number];

type RowOverride = Partial<Pick<TempMediaProductRow, 'photoDone' | 'detailsPending'>>;

function photoCountLabel(count: number): string {
  return count === 1 ? '1 photo' : `${count} photos`;
}

/**
 * TEMPORARY Digital Marketing media tracker view.
 * Price-free by design: displays thumbnail trigger, product identity, photo count, status badges,
 * and 1-tap optimistic Photo updated / Details pending toggles.
 */
export function TempMediaTrackerView({
  initial,
  trackerTableReady,
}: {
  initial: TempMediaProductRow[];
  trackerTableReady: boolean;
}) {
  const router = useRouter();
  const [overrides, setOverrides] = useState<Record<string, RowOverride>>({});
  const [savingKeys, setSavingKeys] = useState<ReadonlySet<string>>(new Set());
  const inFlight = useRef(new Set<string>());

  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<FilterOption>('All');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const [editing, setEditing] = useState<TempMediaProductRow | null>(null);

  // Drop settled overrides whenever a fresh server payload arrives (e.g. after uploading photos or reloading).
  const [seenInitial, setSeenInitial] = useState(initial);
  if (seenInitial !== initial) {
    setSeenInitial(initial);
    setOverrides((prev) => {
      const kept: Record<string, RowOverride> = {};
      for (const [id, patch] of Object.entries(prev)) {
        if (inFlight.current.has(`${id}:photo_done`) || inFlight.current.has(`${id}:details_pending`)) {
          kept[id] = patch;
        }
      }
      return kept;
    });
  }

  const items = useMemo(
    () =>
      initial.map((p) => {
        const patch = overrides[p.id];
        return patch ? { ...p, ...patch } : p;
      }),
    [initial, overrides],
  );

  const deferredQuery = useDeferredValue(query);

  const counts = useMemo(() => {
    let photoDone = 0;
    let photoPending = 0;
    let detailsPending = 0;
    let done = 0;
    for (const p of items) {
      if (p.photoDone) photoDone += 1;
      else photoPending += 1;
      if (p.detailsPending) detailsPending += 1;
      if (p.photoDone && !p.detailsPending) done += 1;
    }
    return { total: items.length, photoDone, photoPending, detailsPending, done };
  }, [items]);

  const tabCounts = useMemo<Record<FilterOption, number>>(
    () => ({
      All: counts.total,
      'Photo pending': counts.photoPending,
      'Details pending': counts.detailsPending,
      Done: counts.done,
    }),
    [counts],
  );

  const filtered = useMemo(() => {
    const words = searchWords(deferredQuery);
    return items.filter((p) => {
      if (words.length && !matchesWords(p.key, words)) return false;
      if (filter === 'Photo pending') return !p.photoDone;
      if (filter === 'Details pending') return p.detailsPending;
      if (filter === 'Done') return p.photoDone && !p.detailsPending;
      return true;
    });
  }, [items, deferredQuery, filter]);

  const visible = filtered.slice(0, limit);
  const hasFilters = Boolean(query.trim()) || filter !== 'All';

  function resetFilters() {
    setQuery('');
    setFilter('All');
    setLimit(PAGE_SIZE);
  }

  async function toggleFlag(product: TempMediaProductRow, flag: TempMediaFlag, nextValue: boolean) {
    if (!trackerTableReady) {
      showFlash('Apply migration 056 in Cloud Supabase SQL Editor to save tracking toggles.');
      return;
    }
    const flightKey = `${product.id}:${flag}`;
    if (inFlight.current.has(flightKey)) return;

    const field = flag === 'photo_done' ? 'photoDone' : 'detailsPending';
    const prevValue = product[field];

    inFlight.current.add(flightKey);
    setSavingKeys(new Set(inFlight.current));
    setOverrides((prev) => ({
      ...prev,
      [product.id]: { ...prev[product.id], [field]: nextValue },
    }));

    const res = await runSafeAction(() => setTempMediaFlag({ productId: product.id, flag, value: nextValue }));

    inFlight.current.delete(flightKey);
    setSavingKeys(new Set(inFlight.current));

    if (res.ok) {
      showFlash(
        flag === 'photo_done'
          ? nextValue
            ? `${product.name} marked photo done`
            : `${product.name} marked photo pending`
          : nextValue
            ? `${product.name} marked details pending`
            : `${product.name} marked details ok`,
      );
    } else {
      setOverrides((prev) => ({
        ...prev,
        [product.id]: { ...prev[product.id], [field]: prevValue },
      }));
      showFlash(res.error);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      {!trackerTableReady ? (
        <Alert tone="info" className="flex items-start gap-2.5">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
          <span>
            Status tracking is paused until migration <code className="rounded-tag bg-surface px-1.5 py-0.5 font-mono text-xs text-ink">056_temp_marketing_media_tracker.sql</code> is run in Cloud Supabase SQL Editor. You can still tap any product thumbnail to upload and edit photos.
          </span>
        </Alert>
      ) : null}

      <section aria-label="Summary" className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 sm:gap-3">
        <div className="rounded-card border border-line bg-surface px-4 py-3">
          <p className="text-xs font-medium text-muted">Total products</p>
          <p className="mt-1 text-2xl leading-tight font-semibold text-ink tabular-nums">{counts.total}</p>
        </div>
        <div className="rounded-card border border-line bg-surface px-4 py-3">
          <p className="text-xs font-medium text-muted">Photos uploaded</p>
          <p className="mt-1 text-2xl leading-tight font-semibold text-ok tabular-nums">{counts.photoDone}</p>
        </div>
        <div className="rounded-card border border-line-strong bg-tint/55 px-4 py-3">
          <p className="text-xs font-medium text-ink-2">Photos pending</p>
          <p className="mt-1 text-2xl leading-tight font-semibold text-primary tabular-nums">{counts.photoPending}</p>
        </div>
        <div className="rounded-card border border-line bg-surface px-4 py-3">
          <p className="text-xs font-medium text-muted">Details pending</p>
          <p className="mt-1 text-2xl leading-tight font-semibold text-gold-ink tabular-nums">{counts.detailsPending}</p>
        </div>
      </section>

      <div className="flex flex-col gap-3">
        <SearchField
          value={query}
          onChange={(v) => {
            setQuery(v);
            setLimit(PAGE_SIZE);
          }}
          label="Search products by name, code, brand, or category"
          placeholder="Search name, code, brand, or category"
          name="media-tracker-search"
        />
        <Pills
          label="Filter media tracker"
          value={filter}
          options={FILTER_OPTIONS}
          counts={tabCounts}
          onChange={(next) => {
            setFilter(next);
            setLimit(PAGE_SIZE);
          }}
        />
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title="No matching products"
          actions={
            hasFilters ? (
              <Button variant="outline" onClick={resetFilters}>
                <RotateCcw aria-hidden />
                Reset filters
              </Button>
            ) : undefined
          }
        >
          {hasFilters ? 'Try a different search term or switch the filter tab.' : 'Products will appear here once added.'}
        </EmptyState>
      ) : (
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted tabular-nums">
            <span>
              Showing {visible.length} of {filtered.length} {filtered.length === 1 ? 'product' : 'products'}
            </span>
            {hasFilters ? (
              <button
                type="button"
                onClick={resetFilters}
                className="hit-44 inline-flex items-center rounded-full px-2 font-semibold text-primary underline underline-offset-4 hover:text-primary-hover"
              >
                Reset filters
              </button>
            ) : null}
          </div>

          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-surface shadow-contact">
            {visible.map((p) => {
              const noPhotos = p.photos === 0;
              const locked = p.publishStatus === 'PENDING_APPROVAL' || p.publishStatus === 'REJECTED';
              const savingPhoto = savingKeys.has(`${p.id}:photo_done`);
              const savingDetails = savingKeys.has(`${p.id}:details_pending`);
              const categoryText = p.categories.slice(0, 2).join(', ');

              return (
                <li
                  key={p.id}
                  className={cn(
                    'flex flex-col gap-2.5 p-3 transition-colors md:flex-row md:items-center md:gap-4 md:px-4',
                    noPhotos && !p.photoDone && 'bg-tint/45',
                  )}
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3 md:items-center">
                    <button
                      type="button"
                      onClick={() => setEditing(p)}
                      aria-label={`Upload or edit photos for ${p.name}`}
                      className="press-sm group relative size-16 shrink-0 overflow-hidden rounded-field bg-tint ring-1 ring-black/10 ring-inset focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:size-[72px]"
                    >
                      {p.thumb ? (
                        <img
                          src={p.thumb}
                          alt=""
                          loading="lazy"
                          decoding="async"
                          className="size-full object-cover object-[50%_82%]"
                        />
                      ) : (
                        <span className="flex size-full flex-col items-center justify-center gap-0.5 text-muted">
                          <ImagePlus className="size-5" strokeWidth={1.6} aria-hidden />
                          <span className="text-[10px] leading-none font-semibold">Add</span>
                        </span>
                      )}
                      {p.thumb ? (
                        <span
                          aria-hidden
                          className="absolute right-1 bottom-1 flex size-6 items-center justify-center rounded-full bg-scrim/65 text-on-scrim opacity-90 transition-opacity group-hover:opacity-100"
                        >
                          <Camera className="size-3.5" strokeWidth={1.8} />
                        </span>
                      ) : null}
                    </button>

                    <div className="flex min-w-0 flex-1 flex-col gap-1">
                      <p className="line-clamp-2 text-[14px] leading-snug font-semibold text-ink md:line-clamp-1">{p.name}</p>
                      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                        <span className="font-mono text-ink-2">{p.sku}</span>
                        <span>{p.brandLabel}</span>
                        {categoryText ? <span className="truncate">{categoryText}</span> : null}
                      </p>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span
                          className={cn(
                            'text-xs font-medium tabular-nums',
                            noPhotos ? 'font-semibold text-danger' : 'text-muted',
                          )}
                        >
                          {photoCountLabel(p.photos)}
                        </span>
                        <Badge
                          className={cn(
                            'px-2 py-0.5 text-[11px]',
                            p.photoDone
                              ? 'border-ok/25 bg-ok/[0.08] text-ok'
                              : noPhotos
                                ? 'border-danger/25 bg-danger/[0.06] text-danger'
                                : 'border-gold/30 bg-gold-soft text-gold-ink',
                          )}
                        >
                          {p.photoDone ? 'Photo done' : 'Photo pending'}
                        </Badge>
                        <Badge
                          className={cn(
                            'px-2 py-0.5 text-[11px]',
                            p.detailsPending
                              ? 'border-gold/30 bg-gold-soft text-gold-ink'
                              : 'border-ok/25 bg-ok/[0.08] text-ok',
                          )}
                        >
                          {p.detailsPending ? 'Details pending' : 'Details ok'}
                        </Badge>
                        {locked ? (
                          <Badge className="px-2 py-0.5 text-[11px] text-muted">
                            {p.publishStatus === 'PENDING_APPROVAL' ? 'In review' : 'Rejected'}
                          </Badge>
                        ) : null}
                      </div>
                    </div>
                  </div>

                  <div className="grid shrink-0 grid-cols-2 gap-2 border-t border-line/60 pt-2.5 md:flex md:items-center md:gap-4 md:border-t-0 md:pt-0">
                    <div className="flex min-h-11 items-center justify-between gap-2 rounded-field bg-tint/55 px-3 md:w-[9.5rem] md:bg-transparent md:px-0">
                      <span className="min-w-0">
                        <span className="block text-[11px] leading-tight font-medium text-muted">Photo</span>
                        <span className="block text-xs leading-tight font-semibold text-ink">
                          {p.photoDone ? 'Done' : 'Pending'}
                        </span>
                      </span>
                      <Switch
                        checked={p.photoDone}
                        disabled={!trackerTableReady || savingPhoto}
                        aria-label={`Mark ${p.name} photo as updated`}
                        onCheckedChange={(v) => void toggleFlag(p, 'photo_done', v)}
                      />
                    </div>
                    <div className="flex min-h-11 items-center justify-between gap-2 rounded-field bg-tint/55 px-3 md:w-[9.5rem] md:bg-transparent md:px-0">
                      <span className="min-w-0">
                        <span className="block text-[11px] leading-tight font-medium text-muted">Details</span>
                        <span className="block text-xs leading-tight font-semibold text-ink">
                          {p.detailsPending ? 'Pending' : 'Ok'}
                        </span>
                      </span>
                      <Switch
                        checked={p.detailsPending}
                        disabled={!trackerTableReady || savingDetails}
                        aria-label={`Mark ${p.name} details as pending`}
                        onCheckedChange={(v) => void toggleFlag(p, 'details_pending', v)}
                      />
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>

          {filtered.length > visible.length ? (
            <div className="flex justify-center pt-1">
              <Button variant="outline" onClick={() => setLimit((prev) => prev + PAGE_SIZE)}>
                Show more ({filtered.length - visible.length} remaining)
              </Button>
            </div>
          ) : null}
        </div>
      )}

      {editing ? (
        <TempPhotoEditorSheet
          productId={editing.id}
          title={editing.name}
          onClose={() => setEditing(null)}
          onSaved={() => router.refresh()}
        />
      ) : null}
    </div>
  );
}
