'use client';

import { swatchBackground } from '@/lib/color-presets';
import { memo } from 'react';
import { Check, Ellipsis, EyeOff, ImageOff, RotateCcw, Trash2 } from 'lucide-react';
import Link from '@/components/app-link';
import { StatusDot } from '@/components/ledger';
import { Switch } from '@/components/ui/switch';
import { formatBrandLabel } from '@/lib/catalogue-shared';
import { formatINR } from '@/lib/money';
import { PUBLISH_DOT, PUBLISH_LABEL } from '@/lib/publish';
import { OUT_OF_STOCK, type StockSummary } from '@/lib/specs';
import { cn } from '@/lib/utils';
import { ANGLE_TARGET } from './angles';
import type { LifecycleKind } from './lifecycle-dialog';
import type { ProductListRow } from './product-list-rows';
import { withAdminProductsReturn } from './return-href';
import { rowOosSet, rowPromoTotal, rowStockSummary } from './row-stock';
import { useRowGestures } from './use-row-gestures';

/** What a row can ask of the list. One object for the list's whole life, so a row re-renders only when its own state moves. */
export type ProductRowApi = {
  beforeOpen: () => void;
  setWholeStock: (id: string, inStock: boolean) => void;
  openStock: (id: string) => void;
  restore: (id: string) => void;
  ask: (id: string, kind: LifecycleKind) => void;
  swipeStart: (id: string) => void;
  setOpen: (id: string, open: boolean) => void;
  startSelecting: (id: string) => void;
  toggle: (id: string) => void;
  menu: (id: string, x: number, y: number) => void;
};

/** A row can be hidden, restored or deleted from the list only once it is published: anything waiting is handled on its review. */
export const canActOn = (p: ProductListRow) => p.publish_status === 'PUBLISHED';
export const isHiddenRow = (p: ProductListRow) => p.publish_status === 'PUBLISHED' && !p.is_active;

/** Compact colour swatch dot: always the true colour (stock state is said in words, never drawn over the colour). */
function SwatchDot({ hex, name, size = 'sm' }: { hex: string | null; name: string; size?: 'xs' | 'sm' }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block shrink-0 rounded-full ring-1 ring-ink/20', size === 'xs' ? 'size-2.5' : 'size-3')}
      style={{ background: swatchBackground(hex, name) }}
    />
  );
}

/**
 * The stock control at the end of a published row (a sibling outside the row's link, so a tap never navigates away): a one-tap
 * `Switch` with a short state line under it. One colour: the switch marks the product in or out of stock. Several colours: the
 * switch opens the stock sheet, where each colour (and the whole product) is switched.
 */
function RowStockControl({
  name,
  summary,
  outCount,
  total,
  saving,
  onToggle,
}: {
  name: string;
  summary: StockSummary;
  outCount: number;
  total: number;
  saving: boolean;
  onToggle: (inStock: boolean) => void;
}) {
  const fullOut = summary === 'out_of_stock';
  const partialOut = summary === 'partial';
  const sheet = total > 1;
  const statusLabel = fullOut ? 'Out of stock' : partialOut ? `${outCount} of ${total} out` : 'In stock';

  return (
    <div className="flex flex-col items-center justify-center py-1">
      <div className="flex h-8 items-center justify-center">
        <Switch
          checked={!fullOut}
          disabled={saving}
          aria-label={sheet ? `${name} stock. Opens the colour stock sheet` : `${name} is in stock`}
          onCheckedChange={onToggle}
          // 60 × 44 to the touch. Amber while some colours are out, so a part-stocked product is seen without reading.
          className={cn('after:-inset-x-1.5 after:-inset-y-2.5', partialOut && 'border-gold bg-gold')}
        />
      </div>
      <span
        aria-hidden
        className={cn(
          'mt-1 text-xs leading-tight font-medium whitespace-nowrap tabular-nums',
          fullOut ? 'text-danger' : partialOut ? 'rounded-full border border-gold/50 bg-gold-soft px-1.5 py-0.5 font-semibold text-gold-ink' : 'text-muted',
        )}
      >
        {statusLabel}
      </span>
    </div>
  );
}

const TRAY_BUTTON = 'flex h-full w-20 flex-col items-center justify-center gap-1 text-xs font-semibold focus-visible:-outline-offset-4';

function ProductRowView({
  row: p,
  full,
  returnHref,
  anglesView,
  showGaps,
  saving,
  problem,
  open,
  selecting,
  selected,
  api,
}: {
  row: ProductListRow;
  /** manage_products. Without it a row is a plain link: no switch, no price, no gesture, no action. */
  full: boolean;
  returnHref: string;
  anglesView: boolean;
  showGaps: boolean;
  saving: boolean;
  problem: string | undefined;
  open: boolean;
  selecting: boolean;
  selected: boolean;
  api: ProductRowApi;
}) {
  const waiting = p.publish_status !== 'PUBLISHED';
  const actionable = full && canActOn(p);
  const hidden = actionable && !p.is_active;
  const pickable = actionable && selecting;
  const variants = p.variants ?? [];
  const isPromo = full && p.is_promo;
  const promoTotal = isPromo ? rowPromoTotal(p) : 0;
  const summary = full ? rowStockSummary(p) : 'in_stock';
  const fullOut = summary === 'out_of_stock';
  const partialOut = summary === 'partial';
  const oos = rowOosSet(p);
  const outCount = fullOut ? variants.length : variants.filter((v) => oos.has(v.id.toLowerCase())).length;
  const showNamedSwatches = variants.length > 0 && variants.length <= 2;

  const { ref, handlers } = useRowGestures({
    enabled: actionable,
    selecting,
    open,
    onSwipeStart: () => api.swipeStart(p.id),
    onOpenChange: (next) => api.setOpen(p.id, next),
    onLongPress: () => api.startSelecting(p.id),
    onMenu: (x, y) => api.menu(p.id, x, y),
  });

  /** A tray button: the row closes, then the same confirmation (or restore) as everywhere else. */
  const fromTray = (run: () => void) => () => {
    api.setOpen(p.id, false);
    run();
  };

  return (
    <li data-row={p.id} className={cn('group/row relative overflow-clip', selecting && 'scroll-mb-56')}>
      {actionable ? (
        // Behind the row until it is swiped aside (keyboard and mouse use the hover actions instead). Not painted at rest, or
        // its edge would show through as a hairline; on the way shut it stays until the row has covered it.
        <div
          inert={!open}
          className="invisible absolute inset-y-0 right-0 flex transition-[visibility] duration-200 group-has-[[data-dragging]]/row:visible group-has-[[data-open=true]]/row:visible"
        >
          {hidden ? (
            <button type="button" disabled={saving} onClick={fromTray(() => api.restore(p.id))} className={cn(TRAY_BUTTON, 'bg-soft text-ink disabled:opacity-60')}>
              <RotateCcw aria-hidden className="size-5" />
              Restore
            </button>
          ) : (
            <button type="button" onClick={fromTray(() => api.ask(p.id, 'hide'))} className={cn(TRAY_BUTTON, 'bg-soft text-ink')}>
              <EyeOff aria-hidden className="size-5" />
              Hide
            </button>
          )}
          <button type="button" onClick={fromTray(() => api.ask(p.id, 'delete'))} className={cn(TRAY_BUTTON, 'bg-danger text-on-primary')}>
            <Trash2 aria-hidden className="size-5" />
            Delete
          </button>
        </div>
      ) : null}

      <div
        ref={ref}
        data-open={open}
        {...handlers}
        className={cn(
          'relative bg-surface transition-transform duration-[240ms] ease-[var(--ease-arch)] data-dragging:transition-none data-[open=false]:duration-[180ms] motion-reduce:transition-none',
          // Vertical scrolling and pinch stay with the browser; a sideways drag is the row's.
          actionable && 'touch-pan-y touch-pinch-zoom [-webkit-touch-callout:none] pointer-coarse:select-none',
        )}
      >
        <div
          className={cn(
            'transition-colors',
            fullOut || hidden ? 'bg-tint/65' : partialOut ? 'bg-gold-soft/35' : null,
            pickable && selected && 'bg-primary/[0.07]',
          )}
        >
          <div className="flex items-center">
            <div className="relative flex min-w-0 flex-1 self-stretch">
              <Link
                href={withAdminProductsReturn(waiting ? `/pending/products/${p.id}` : `/admin/products/${p.id}`, returnHref)}
                onClick={api.beforeOpen}
                draggable={false}
                tabIndex={pickable ? -1 : undefined}
                aria-hidden={pickable || undefined}
                className="flex min-w-0 flex-1 items-center gap-3 py-2.5 pr-2 pl-3 hover:bg-paper/45 focus-visible:-outline-offset-2"
              >
                <span className="relative flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-field sm:size-16 bg-tint ring-1 ring-ink/8">
                  {p.hero ? (
                    <img src={p.hero} alt="" loading="lazy" draggable={false} className="size-full object-cover object-[50%_82%]" />
                  ) : (
                    <ImageOff className="size-5 text-muted" aria-label="No photo" />
                  )}
                  {pickable ? (
                    <span
                      aria-hidden
                      className={cn(
                        'fade-in absolute top-1 left-1 flex size-6 items-center justify-center rounded-full border shadow-contact',
                        selected ? 'border-primary bg-primary text-on-primary' : 'border-field bg-surface',
                      )}
                    >
                      {selected ? <Check className="size-4" /> : null}
                    </span>
                  ) : null}
                </span>

                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  {/* Line 1: Name + status ONLY when NOT Published */}
                  <span className="flex min-w-0 flex-wrap items-center gap-x-1.5">
                    <span className="line-clamp-2 text-[15px] leading-snug font-semibold text-ink">{p.name}</span>
                    {waiting ? (
                      <StatusDot dot={PUBLISH_DOT[p.publish_status]} className="shrink-0">
                        {PUBLISH_LABEL[p.publish_status]}
                      </StatusDot>
                    ) : !p.is_active ? (
                      <span className="shrink-0 rounded-full bg-soft px-2 py-1 text-xs leading-none font-medium text-ink-2">
                        Hidden
                      </span>
                    ) : isPromo ? (
                      <span className="shrink-0 rounded-full bg-gold-soft px-2 py-0.5 text-[11px] leading-tight font-semibold text-gold-ink">
                        Promo
                      </span>
                    ) : null}
                  </span>

                  {/* Line 2: brand (never cut off) and code; prices under them on a phone, in their own column from 768px (full priced users only) */}
                  <span className="flex min-w-0 flex-wrap items-baseline gap-x-1 text-[13px] text-muted">
                    <span className="shrink-0">{formatBrandLabel(p.brand)},</span>
                    <span translate="no" className="min-w-0 break-words tabular-nums">
                      {p.sku_code}
                    </span>
                  </span>
                  {p.prices ? (
                    <span className="flex flex-wrap items-baseline gap-x-2.5 text-[13px] whitespace-nowrap tabular-nums md:hidden">
                      <span className="font-semibold text-ink">Dealer {formatINR(p.prices.dp, { whole: true })}</span>
                      <span className="text-muted">MRP {formatINR(p.prices.mrp, { whole: true })}</span>
                    </span>
                  ) : null}

                  {/* Line 3: Colour swatches (always the true colour, no strike; OOS is said in words) */}
                  <span className="mt-0.5 flex min-w-0 items-center gap-1.5">
                    {variants.length > 0 ? (
                      showNamedSwatches ? (
                        <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                          {variants.map((v) => {
                            const vOut = fullOut || oos.has(v.id.toLowerCase());
                            return (
                              <span
                                key={v.id}
                                title={vOut ? `${v.color_name} (${OUT_OF_STOCK})` : v.color_name}
                                className={cn('inline-flex min-w-0 items-center gap-1 text-xs leading-tight', vOut ? 'text-muted' : 'text-ink-2')}
                              >
                                <SwatchDot hex={v.color_hex} name={v.color_name} size="xs" />
                                <span className="max-w-[5.5rem] truncate">{v.color_name}</span>
                                {vOut ? <span className="shrink-0 text-xs font-semibold text-danger">Out</span> : null}
                              </span>
                            );
                          })}
                        </span>
                      ) : (
                        <span className="flex min-w-0 items-center gap-1">
                          {variants.slice(0, 4).map((v) => {
                            const vOut = fullOut || oos.has(v.id.toLowerCase());
                            return (
                              <span key={v.id} title={vOut ? `${v.color_name} (${OUT_OF_STOCK})` : v.color_name} className="inline-flex">
                                <SwatchDot hex={v.color_hex} name={v.color_name} size="sm" />
                              </span>
                            );
                          })}
                          {variants.length > 4 ? <span className="text-xs text-muted tabular-nums">+{variants.length - 4}</span> : null}
                          {showGaps && p.uncovered ? (
                            <span className="ml-1 truncate text-xs text-muted">{p.uncovered} without a photo</span>
                          ) : partialOut ? (
                            <span className="ml-1 truncate text-xs font-medium text-gold-ink">
                              {variants.filter((v) => oos.has(v.id.toLowerCase())).map((v) => v.color_name).join(', ')} out
                            </span>
                          ) : null}
                        </span>
                      )
                    ) : (
                      <span className="truncate text-xs text-muted">
                        {p.colours} {p.colours === 1 ? 'colour' : 'colours'}
                        {showGaps && p.uncovered ? `, ${p.uncovered} without a photo` : ''}
                      </span>
                    )}
                  </span>
                  {anglesView ? (
                    <span className="text-xs leading-tight font-medium text-ink-2 tabular-nums">
                      {p.heroPhotoCount} of {ANGLE_TARGET} photos
                    </span>
                  ) : null}
                </span>
                {p.prices ? (
                  <span className="hidden w-36 shrink-0 flex-col items-end text-sm whitespace-nowrap tabular-nums md:flex">
                    <span className="font-semibold text-ink">Dealer {formatINR(p.prices.dp, { whole: true })}</span>
                    <span className="text-muted">MRP {formatINR(p.prices.mrp, { whole: true })}</span>
                  </span>
                ) : null}
              </Link>

              {pickable ? (
                // Laid over the link, which stays where it is: a tap anywhere on the row ticks it and nothing moves.
                <label className="absolute inset-0 cursor-pointer has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-primary">
                  <input type="checkbox" className="sr-only" checked={selected} onChange={() => api.toggle(p.id)} aria-label={`Select ${p.name}, ${p.sku_code}`} />
                </label>
              ) : null}
            </div>

            {/* A mouse or keyboard has no swipe: one ⋯ in its own column, so it never covers a price. */}
            {actionable && !selecting ? (
              <button
                type="button"
                aria-haspopup="menu"
                aria-label={`More for ${p.name}`}
                onClick={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  api.menu(p.id, r.left, r.bottom);
                }}
                className="flex size-11 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-tint hover:text-ink pointer-coarse:hidden"
              >
                <Ellipsis aria-hidden className="size-5" />
              </button>
            ) : null}

            {/* One trailing column, the same width on every row. While selecting it stays in place and takes no taps. */}
            {actionable ? (
              <div data-no-swipe inert={selecting} className={cn('flex w-20 shrink-0 flex-col items-center justify-center py-1.5 pr-1 transition-opacity sm:w-[5.25rem] sm:pr-2', selecting && 'opacity-35')}>
                {hidden ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => api.restore(p.id)}
                    aria-label={`Restore ${p.name}`}
                    className="press-sm inline-flex min-h-11 w-full items-center justify-center rounded-full border border-line bg-surface px-1 text-center text-xs leading-tight font-semibold text-ink transition-colors hover:bg-tint disabled:text-muted"
                  >
                    Restore
                  </button>
                ) : isPromo ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => api.openStock(p.id)}
                    aria-label={`Edit promotional stock for ${p.name} (${promoTotal === 0 ? 'Sold out' : `${promoTotal} left`})`}
                    className={cn(
                      'press-sm inline-flex min-h-11 w-full flex-col items-center justify-center rounded-field border px-1.5 py-1 text-center text-xs leading-tight font-semibold tabular-nums transition-colors disabled:opacity-50',
                      promoTotal === 0
                        ? 'border-danger/35 bg-danger/[0.06] text-danger hover:bg-danger/10'
                        : promoTotal <= 2
                          ? 'border-gold/45 bg-gold-soft/75 text-gold-ink hover:bg-gold-soft'
                          : 'border-line bg-surface text-ink hover:bg-tint',
                    )}
                  >
                    <span>{promoTotal === 0 ? 'Sold out' : `${promoTotal} left`}</span>
                    <span className="text-[11px] font-medium text-muted">Edit qty</span>
                  </button>
                ) : (
                  <RowStockControl
                    name={p.name}
                    summary={summary}
                    outCount={outCount}
                    total={variants.length}
                    saving={saving}
                    onToggle={(inStock) => (variants.length > 1 ? api.openStock(p.id) : api.setWholeStock(p.id, inStock))}
                  />
                )}
              </div>
            ) : null}
          </div>

          {problem ? (
            <p role="alert" className="px-3 pb-2.5 text-xs text-danger">
              {p.name} was not changed. {problem}
            </p>
          ) : null}
        </div>
      </div>
    </li>
  );
}

export const ProductRow = memo(ProductRowView);
