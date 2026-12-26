'use client';

import { useDeferredValue, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from '@/components/app-link';
import { Eye, History, ImageOff, Loader2, MapPin, Minus, PackagePlus, Pencil, Plus, RotateCcw, SearchX, Settings2, Tag } from 'lucide-react';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { showFlash } from '@/components/flash';
import { PageBackLink } from '@/components/page-back-link';
import { SearchField } from '@/components/search-field';
import { ActionMenu } from '@/components/ui/action-menu';
import { BrandMark } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { EmptyState } from '@/components/ui/empty-state';
import { FILTER_ON } from '@/components/ui/pill-styles';
import { ScrollRail } from '@/components/ui/scroll-rail';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { runSafeAction } from '@/lib/net-action';
import { formatPromoWindow, promoCampaignStatus, type PromoSettings } from '@/lib/promo-shared';
import { matchesWords, searchWords } from '@/lib/search-normalize';
import { cn } from '@/lib/utils';
import { savePromoProductAction, type PromoSaveResult } from './actions';
import { AddPromoDialog, type PromoAdminItem } from './add-promo-dialog';
import { PromoLedgerSheet } from './promo-ledger-sheet';
import { PromoSettingsDialog } from './promo-settings-dialog';

type StockFilter = 'all' | 'in-stock' | 'low-stock' | 'sold-out' | 'in-drafts' | 'floor' | 'app-only';

const STATUS_BADGE: Record<'live' | 'scheduled' | 'ended' | 'paused', { label: string; dot: string; text: string }> = {
  live: { label: 'Live', dot: 'bg-ok', text: 'text-ok' },
  scheduled: { label: 'Scheduled', dot: 'bg-gold', text: 'text-gold-ink' },
  ended: { label: 'Ended', dot: 'bg-line-strong', text: 'text-ink-2' },
  paused: { label: 'Off', dot: 'bg-line-strong', text: 'text-ink-2' },
};

const totalPieces = (item: PromoAdminItem, draft?: Record<string, number>) =>
  item.variants.reduce((sum, v) => sum + (draft && v.id in draft ? draft[v.id] : v.promo_stock), 0);

const totalInDraft = (item: PromoAdminItem) => item.variants.reduce((sum, v) => sum + v.inDraftQty, 0);

/**
 * Dedicated Manager & Owner stock board (`/admin/promotions`).
 * Three rows before the list (title with `+ Add` and ⋯, one slim four-figure strip that filters, search with the filter rail),
 * then per-colour fixed stock steppers with instant per-model Save. Settings, stock activity and the live page sit under ⋯.
 */
export function PromotionsManagerView({
  initialItems,
  initialCandidates,
  initialSettings,
  isOwner,
  canOpenOrders,
}: {
  initialItems: PromoAdminItem[];
  initialCandidates: PromoAdminItem[];
  initialSettings: PromoSettings;
  isOwner: boolean;
  canOpenOrders: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState<PromoAdminItem[]>(initialItems);
  const [candidates, setCandidates] = useState<PromoAdminItem[]>(initialCandidates);
  const [settings, setSettings] = useState<PromoSettings>(initialSettings);

  // Sync fresh server props after router.refresh()
  const [seenProps, setSeenProps] = useState({ initialItems, initialCandidates, initialSettings });
  if (seenProps.initialItems !== initialItems || seenProps.initialCandidates !== initialCandidates || seenProps.initialSettings !== initialSettings) {
    setSeenProps({ initialItems, initialCandidates, initialSettings });
    setItems(initialItems);
    setCandidates(initialCandidates);
    setSettings(initialSettings);
  }

  // Per-product unsaved stock edits (`productId -> { variantId -> qty }`).
  const [drafts, setDrafts] = useState<Record<string, Record<string, number>>>({});
  const [savingIds, setSavingIds] = useState<ReadonlySet<string>>(new Set());
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});

  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<StockFilter>('all');
  const [addOpen, setAddOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [ledgerTarget, setLedgerTarget] = useState<{ open: boolean; product: { id: string; name: string } | null }>({
    open: false,
    product: null,
  });
  const [confirmReturn, setConfirmReturn] = useState<PromoAdminItem | null>(null);
  const [returning, setReturning] = useState(false);
  const [returnError, setReturnError] = useState<string | null>(null);

  const deferredQ = useDeferredValue(q);

  const metrics = useMemo(() => {
    let pieces = 0;
    let inDrafts = 0;
    let soldOut = 0;
    let lowStock = 0;
    let inStock = 0;
    let onFloor = 0;
    let appOnly = 0;
    for (const item of items) {
      const p = totalPieces(item);
      const d = totalInDraft(item);
      pieces += p;
      inDrafts += d;
      if (p <= 0) soldOut += 1;
      else {
        inStock += 1;
        if (p <= 2) lowStock += 1;
      }
      if (item.displayFloor) onFloor += 1;
      else appOnly += 1;
    }
    return { models: items.length, pieces, inDrafts, soldOut, lowStock, inStock, onFloor, appOnly };
  }, [items]);

  const filtered = useMemo(() => {
    const words = searchWords(deferredQ);
    return items.filter((item) => {
      if (!matchesWords(item.searchKey, words)) return false;
      const p = totalPieces(item);
      if (filter === 'in-stock') return p > 0;
      if (filter === 'low-stock') return p > 0 && p <= 2;
      if (filter === 'sold-out') return p <= 0;
      if (filter === 'in-drafts') return totalInDraft(item) > 0;
      if (filter === 'floor') return item.displayFloor;
      if (filter === 'app-only') return !item.displayFloor;
      return true;
    });
  }, [items, deferredQ, filter]);

  function setQty(item: PromoAdminItem, variantId: string, nextQty: number) {
    const clamped = Math.min(99999, Math.max(0, Math.floor(nextQty)));
    setRowErrors((prev) => {
      if (!(item.id in prev)) return prev;
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });
    setDrafts((prev) => {
      const base = prev[item.id] ?? Object.fromEntries(item.variants.map((v) => [v.id, v.promo_stock]));
      const updated = { ...base, [variantId]: clamped };
      const unchanged = item.variants.every((v) => updated[v.id] === v.promo_stock);
      if (unchanged) {
        const copy = { ...prev };
        delete copy[item.id];
        return copy;
      }
      return { ...prev, [item.id]: updated };
    });
  }

  function resetRow(productId: string) {
    setDrafts((prev) => {
      const copy = { ...prev };
      delete copy[productId];
      return copy;
    });
    setRowErrors((prev) => {
      const copy = { ...prev };
      delete copy[productId];
      return copy;
    });
  }

  async function saveRow(item: PromoAdminItem) {
    const draft = drafts[item.id];
    if (!draft || savingIds.has(item.id)) return;
    setSavingIds((prev) => new Set(prev).add(item.id));
    setRowErrors((prev) => {
      const copy = { ...prev };
      delete copy[item.id];
      return copy;
    });
    const res = await runSafeAction(() =>
      savePromoProductAction({
        productId: item.id,
        isPromo: true,
        displayFloor: item.displayFloor,
        variantStocks: draft,
      }),
    );
    setSavingIds((prev) => {
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
    if (!res.ok) {
      setRowErrors((prev) => ({ ...prev, [item.id]: res.error }));
      return;
    }
    setItems((prev) =>
      prev.map((p) =>
        p.id !== item.id
          ? p
          : {
              ...p,
              displayFloor: res.data.displayFloor,
              variants: p.variants.map((v) => ({
                ...v,
                promo_stock: v.id in res.data.variantStocks ? res.data.variantStocks[v.id] : v.promo_stock,
              })),
            },
      ),
    );
    resetRow(item.id);
    showFlash(`${item.name}: ${res.data.totalStock === 0 ? 'Sold out' : `${res.data.totalStock} left`}`);
    router.refresh();
  }

  async function toggleFloor(item: PromoAdminItem) {
    if (savingIds.has(item.id)) return;
    const nextFloor = !item.displayFloor;
    setSavingIds((prev) => new Set(prev).add(item.id));
    const res = await runSafeAction(() =>
      savePromoProductAction({
        productId: item.id,
        isPromo: true,
        displayFloor: nextFloor,
      }),
    );
    setSavingIds((prev) => {
      const next = new Set(prev);
      next.delete(item.id);
      return next;
    });
    if (!res.ok) {
      setRowErrors((prev) => ({ ...prev, [item.id]: res.error }));
      return;
    }
    setItems((prev) => prev.map((p) => (p.id === item.id ? { ...p, displayFloor: res.data.displayFloor } : p)));
    showFlash(nextFloor ? `${item.name} marked on G3 floor` : `${item.name} marked app-only`);
  }

  async function confirmReturnToCatalogue() {
    if (!confirmReturn || returning) return;
    setReturning(true);
    setReturnError(null);
    const target = confirmReturn;
    const res = await runSafeAction(() =>
      savePromoProductAction({
        productId: target.id,
        isPromo: false,
        note: 'Returned to regular catalogue',
      }),
    );
    setReturning(false);
    if (!res.ok) {
      setReturnError(res.error);
      return;
    }
    setItems((prev) => prev.filter((p) => p.id !== target.id));
    setCandidates((prev) =>
      [{ ...target, displayFloor: true }, ...prev].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
    );
    resetRow(target.id);
    setConfirmReturn(null);
    showFlash(`${target.name} returned to ${formatBrandLabel(target.brand)}`);
    router.refresh();
  }

  function handleMovedFromCatalogue(moved: PromoSaveResult[]) {
    const movedMap = new Map(moved.map((m) => [m.productId, m]));
    const newlyAdded: PromoAdminItem[] = [];
    setCandidates((prev) =>
      prev.filter((c) => {
        const hit = movedMap.get(c.id);
        if (!hit) return true;
        newlyAdded.push({
          ...c,
          displayFloor: hit.displayFloor,
          variants: c.variants.map((v) => ({
            ...v,
            promo_stock: v.id in hit.variantStocks ? hit.variantStocks[v.id] : v.promo_stock,
          })),
        });
        return false;
      }),
    );
    if (newlyAdded.length) {
      setItems((prev) =>
        [...newlyAdded, ...prev].sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
      );
    }
    router.refresh();
  }

  const statusKey = promoCampaignStatus(settings);
  const badge = STATUS_BADGE[statusKey];
  const windowLabel = formatPromoWindow(settings.starts_at, settings.ends_at);
  const hasMixedFloor = metrics.onFloor > 0 && metrics.appOnly > 0;

  const pills: { key: StockFilter; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: metrics.models },
    { key: 'in-stock', label: 'In stock', count: metrics.inStock },
    { key: 'low-stock', label: 'Low stock', count: metrics.lowStock },
    { key: 'sold-out', label: 'Sold out', count: metrics.soldOut },
    // Chosen from the strip above: it gets its own pill only while it is on, so the rail always names the view.
    ...(filter === 'in-drafts' ? [{ key: 'in-drafts' as const, label: 'In drafts', count: items.filter((i) => totalInDraft(i) > 0).length }] : []),
    ...(hasMixedFloor
      ? [
          { key: 'floor' as const, label: 'On G3 floor', count: metrics.onFloor },
          { key: 'app-only' as const, label: 'App-only', count: metrics.appOnly },
        ]
      : []),
  ];

  /** The strip: four figures on one line, each a filter. `marks` is off where the tint would double the rail's. */
  const figures: { key: StockFilter; label: string; value: number; marks: boolean; tone?: string }[] = [
    { key: 'all', label: 'Models', value: metrics.models, marks: false },
    { key: 'in-stock', label: 'Pieces', value: metrics.pieces, marks: false },
    { key: 'in-drafts', label: 'In drafts', value: metrics.inDrafts, marks: true, tone: metrics.inDrafts > 0 ? 'text-gold-ink' : undefined },
    { key: 'sold-out', label: 'Sold out', value: metrics.soldOut, marks: true, tone: metrics.soldOut > 0 ? 'text-danger' : undefined },
  ];

  return (
    <div className="flex flex-col gap-2 sm:gap-3">
      {/* Row 1: title with the campaign's state, the one primary action, ⋯ for the rest. */}
      <div>
        {isOwner ? <PageBackLink href="/admin" label="Admin" /> : null}
        <header className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h1 className="page-title max-sm:text-2xl">Promotions &amp; stock</h1>
            <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-[13px] text-muted">
              <span aria-hidden className={cn('size-2 shrink-0 rounded-full', badge.dot)} />
              <span className={cn('shrink-0 font-semibold', badge.text)}>{badge.label}</span>
              <span className="truncate">{windowLabel ?? (settings.dealer_visible ? 'Dealers see it' : 'Staff only')}</span>
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button type="button" onClick={() => setAddOpen(true)} className="px-3.5 sm:px-5">
              <Plus aria-hidden className="size-4" />
              <span className="sm:hidden">Add</span>
              <span className="max-sm:hidden">Add from catalogue</span>
            </Button>
            <ActionMenu
              label="More promotion tools"
              items={[
                { key: 'new', label: 'New product', icon: <PackagePlus aria-hidden />, href: '/admin/products/new' },
                { key: 'settings', label: 'Settings', icon: <Settings2 aria-hidden />, onSelect: () => setSettingsOpen(true) },
                { key: 'activity', label: 'Stock activity', icon: <History aria-hidden />, onSelect: () => setLedgerTarget({ open: true, product: null }) },
                { key: 'live', label: 'View live page', icon: <Eye aria-hidden />, href: '/promotions' },
              ]}
            />
          </div>
        </header>
      </div>

      {/* Row 2: the four figures, one line. */}
      <div role="group" aria-label="Stock summary" className="grid grid-cols-4 divide-x divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">
        {figures.map((f) => (
          <button
            key={f.key}
            type="button"
            aria-pressed={f.marks ? filter === f.key : undefined}
            onClick={() => setFilter(f.marks && filter === f.key ? 'all' : f.key)}
            className="flex min-h-12 min-w-0 flex-col items-center justify-center px-1 py-1 transition-colors hover:bg-tint/60 focus-visible:-outline-offset-2 aria-pressed:bg-primary/[0.09]"
          >
            <span className={cn('text-[17px] leading-tight font-semibold text-ink tabular-nums', f.tone)}>{f.value}</span>
            <span className="max-w-full truncate text-xs leading-tight text-muted">{f.label}</span>
          </button>
        ))}
      </div>

      {/* Row 3: search, then the filter rail (beside it from 768px). */}
      {items.length > 0 ? (
        <div className="flex flex-col gap-1 md:flex-row md:items-center md:gap-3">
          <SearchField
            name="promo-search"
            label="Search promotion products by name, code or colour"
            placeholder="Search name or code"
            className="min-w-0 md:w-72 md:shrink-0"
            value={q}
            onChange={setQ}
          />
          <div className="min-w-0 md:flex-1">
            <ScrollRail as="div" className="-mx-4 px-4 py-1 md:mx-0 md:px-0.5">
              <div role="group" aria-label="Filter by stock" className="flex w-max items-center gap-1.5">
                {pills.map((pill) => {
                  const on = filter === pill.key;
                  return (
                    <button
                      key={pill.key}
                      type="button"
                      aria-pressed={on}
                      onClick={() => setFilter(pill.key)}
                      className={cn(
                        'press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-semibold whitespace-nowrap transition-colors',
                        on ? FILTER_ON : 'border-line bg-surface text-ink-2 hover:border-line-strong hover:text-ink',
                      )}
                    >
                      <span>{pill.label}</span>
                      <span className={cn('tabular-nums', on ? 'text-ink-2' : 'text-muted')}>{pill.count}</span>
                    </button>
                  );
                })}
              </div>
            </ScrollRail>
          </div>
        </div>
      ) : null}

      {/* Main Inline Fixed-Stock Board */}
      {items.length === 0 ? (
        <EmptyState
          icon={<Tag />}
          title="No products in Promotions yet"
          actions={
            <Button onClick={() => setAddOpen(true)}>
              <Plus aria-hidden /> Add from catalogue
            </Button>
          }
        >
          Pick published products from your catalogue and set their exact piece counts per colour.
        </EmptyState>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<SearchX />}
          title="No promo models match"
          actions={
            <Button
              variant="outline"
              onClick={() => {
                setQ('');
                setFilter('all');
              }}
            >
              Show all {items.length} models
            </Button>
          }
        >
          Try another search or switch back to All.
        </EmptyState>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface shadow-contact">
          {filtered.map((item) => {
            const draft = drafts[item.id];
            const dirty = Boolean(draft);
            const busy = savingIds.has(item.id);
            const piecesLeft = totalPieces(item, draft);
            const heldInDrafts = totalInDraft(item);
            const soldOut = piecesLeft <= 0;
            const low = piecesLeft > 0 && piecesLeft <= 2;
            const err = rowErrors[item.id];

            return (
              <li
                key={item.id}
                className={cn(
                  'flex flex-col gap-3 p-4 transition-colors sm:p-5',
                  soldOut && !dirty && 'bg-tint/45',
                  dirty && 'bg-gold-soft/20',
                )}
              >
                {/* Model header row */}
                <div className="flex items-start gap-3">
                  <Link
                    href={`/admin/products/${item.id}`}
                    className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint ring-1 ring-ink/8 sm:size-16"
                  >
                    {item.hero ? (
                      <img src={item.hero} alt="" loading="lazy" className="size-full object-cover" />
                    ) : (
                      <ImageOff className="size-5 text-muted" aria-label="No photo" />
                    )}
                  </Link>

                  <div className="min-w-0 flex-1">
                    <Link href={`/admin/products/${item.id}`} className="hit-44 inline-block text-[15px] leading-snug font-semibold text-ink hover:text-primary">
                      {item.name}
                    </Link>
                    <div className="mt-0.5 flex min-w-0 items-baseline gap-2.5">
                      <BrandMark brand={item.brand} className="shrink-0" />
                      <span className="min-w-0 truncate font-mono text-xs text-muted tabular-nums" translate="no">
                        {item.sku_code}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums">
                      <span className={cn('font-semibold', soldOut ? 'text-danger' : low ? 'text-gold-ink' : 'text-ink')}>
                        {soldOut ? 'Sold out' : `${piecesLeft} ${piecesLeft === 1 ? 'piece' : 'pieces'} left`}
                      </span>
                      {heldInDrafts > 0 ? <span className="font-medium text-gold-ink">{heldInDrafts} in drafts</span> : null}
                      <span className="text-muted">{item.displayFloor ? 'G3 floor' : 'App-only'}</span>
                    </div>
                  </div>

                  <ActionMenu
                    label={`Actions for ${item.name}`}
                    items={[
                      {
                        key: 'edit',
                        label: 'Edit product details',
                        icon: <Pencil aria-hidden />,
                        href: `/admin/products/${item.id}`,
                      },
                      {
                        key: 'activity',
                        label: 'Stock activity',
                        icon: <History aria-hidden />,
                        onSelect: () => setLedgerTarget({ open: true, product: { id: item.id, name: item.name } }),
                      },
                      {
                        key: 'floor',
                        label: item.displayFloor ? 'Mark as app-only' : 'Mark on G3 floor',
                        icon: <MapPin aria-hidden />,
                        onSelect: () => void toggleFloor(item),
                      },
                      {
                        key: 'return',
                        label: 'Return to regular catalogue',
                        icon: <RotateCcw aria-hidden />,
                        tone: 'danger',
                        onSelect: () => {
                          setReturnError(null);
                          setConfirmReturn(item);
                        },
                      },
                    ]}
                  />
                </div>

                {/* Per-colour stock: hairline rows, two columns from 768px. An odd last one takes the whole row, so none sits alone. */}
                <ul className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
                  {item.variants.map((v) => {
                    const qty = draft && v.id in draft ? draft[v.id] : v.promo_stock;
                    const changed = qty !== v.promo_stock;
                    return (
                      <li
                        key={v.id}
                        className={cn(
                          'flex min-w-0 items-center justify-between gap-3 border-t border-line py-2 md:last:odd:col-span-2',
                          changed && 'bg-primary/[0.04]',
                        )}
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <ColourSwatch hex={v.color_hex} name={v.color_name} size="chip" unavailable={qty <= 0} />
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ink">{v.color_name}</p>
                            <p className="flex flex-wrap items-baseline gap-x-2 text-[11px] tabular-nums">
                              <span className="truncate font-mono text-muted" translate="no">
                                {v.variant_sku || 'No code'}
                              </span>
                              {v.inDraftQty > 0 ? <span className="font-medium whitespace-nowrap text-gold-ink">{v.inDraftQty} in drafts</span> : null}
                            </p>
                          </div>
                        </div>

                        <div
                          role="group"
                          aria-label={`${item.name} ${v.color_name} stock`}
                          className="inline-flex shrink-0 items-center rounded-full border border-field bg-surface"
                        >
                          <button
                            type="button"
                            aria-label={`Decrease ${v.color_name} stock`}
                            disabled={busy || qty <= 0}
                            onClick={() => setQty(item, v.id, qty - 1)}
                            className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                          >
                            <Minus className="size-4" aria-hidden />
                          </button>
                          <input
                            aria-label={`${v.color_name} stock quantity`}
                            inputMode="numeric"
                            autoComplete="off"
                            value={qty}
                            disabled={busy}
                            onChange={(e) => {
                              const n = Number(e.target.value.replace(/\D/g, ''));
                              setQty(item, v.id, Number.isFinite(n) ? n : 0);
                            }}
                            className={cn(
                              'h-11 w-12 bg-transparent text-center text-sm font-semibold tabular-nums',
                              qty <= 0 && 'text-danger',
                            )}
                          />
                          <button
                            type="button"
                            aria-label={`Increase ${v.color_name} stock`}
                            disabled={busy || qty >= 99999}
                            onClick={() => setQty(item, v.id, qty + 1)}
                            className="press flex size-11 items-center justify-center rounded-full hover:bg-ink/5 disabled:opacity-35"
                          >
                            <Plus className="size-4" aria-hidden />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {/* Inline instant Save / Reset controls when any colour quantity is edited */}
                {dirty ? (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => resetRow(item.id)} className="min-h-11">
                      Reset
                    </Button>
                    <Button type="button" size="sm" disabled={busy} onClick={() => void saveRow(item)} className="min-h-11 px-5">
                      {busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
                      Save stock
                    </Button>
                  </div>
                ) : null}

                {err ? (
                  <p role="alert" className="text-xs font-medium text-danger">
                    {err}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {/* Dialogs */}
      <AddPromoDialog
        open={addOpen}
        onClose={() => setAddOpen(false)}
        candidates={candidates}
        onMoved={handleMovedFromCatalogue}
      />

      <PromoSettingsDialog
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        isOwner={isOwner}
        onSaved={(next) => {
          setSettings(next);
          router.refresh();
        }}
      />

      <PromoLedgerSheet
        open={ledgerTarget.open}
        onClose={() => setLedgerTarget((prev) => ({ ...prev, open: false }))}
        productFilter={ledgerTarget.product}
        canOpenOrders={canOpenOrders}
      />

      <FloatingDialog
        open={confirmReturn !== null}
        onClose={() => {
          if (!returning) setConfirmReturn(null);
        }}
        title="Return to regular catalogue?"
        size="sm"
        busy={returning}
        focusSelector={null}
        footer={
          <DialogActions>
            <Button variant="ghost" onClick={() => setConfirmReturn(null)} disabled={returning}>
              Cancel
            </Button>
            <Button onClick={() => void confirmReturnToCatalogue()} disabled={returning}>
              {returning ? <Loader2 className="animate-spin" aria-hidden /> : null}
              Return to {confirmReturn ? formatBrandLabel(confirmReturn.brand) : 'catalogue'}
            </Button>
          </DialogActions>
        }
      >
        {confirmReturn ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-pretty text-ink-2">
              <span className="font-semibold text-ink">{confirmReturn.name}</span> will move back to{' '}
              <span className="font-semibold text-ink">{formatBrandLabel(confirmReturn.brand)}</span> in the main catalogue. All photos, colours and prices stay intact.
            </p>
            {returnError ? (
              <p role="alert" className="text-sm font-medium text-danger">
                {returnError}
              </p>
            ) : null}
          </div>
        ) : null}
      </FloatingDialog>
    </div>
  );
}
