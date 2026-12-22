'use client';

import { memo } from 'react';
import { Check, EyeOff, ImageOff, RotateCcw, Trash2 } from 'lucide-react';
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
import { rowOosSet, rowStockSummary } from './row-stock';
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
function SwatchDot({ hex, size = 'sm' }: { hex: string | null; size?: 'xs' | 'sm' }) {
  return (
    <span
      aria-hidden
      className={cn('inline-block shrink-0 rounded-full ring-1 ring-ink/20', size === 'xs' ? 'size-2.5' : 'size-3')}
      style={{ background: hex ?? 'var(--tint)' }}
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
  const statusLabel = fullOut ? 'Out' : partialOut ? `${outCount}/${total} out` : sheet ? `${total} colours` : 'In stock';

  return (
    <div className="flex flex-col items-center justify-center py-1">
      <div className="flex h-8 items-center justify-center">
        <Switch
          checked={!fullOut}
          disabled={saving}
          aria-label={sheet ? `${name} stock. Opens the colour stock sheet` : `${name} is in stock`}
          onCheckedChange={onToggle}
          className="after:-inset-x-1.5 after:-top-1.5 after:-bottom-0.5"
        />
      </div>
      <span
        aria-hidden
        className={cn(
          'mt-0.5 text-[10px] leading-none font-semibold whitespace-nowrap tabular-nums',
          fullOut ? 'text-danger' : partialOut ? 'text-gold-ink' : 'text-muted',
        )}
      >
        {statusLabel}
      </span>
    </div>
  );
}

const TRAY_BUTTON = 'flex h-full w-20 flex-col items-center justify-center gap-1 text-xs font-semibold focus-visible:-outline-offset-4';
const HOVER_BUTTON =
  'press-sm hit-44 inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3 text-xs font-semibold shadow-contact transition-colors hover:bg-tint';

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
            <button type="button" disabled={saving} onClick={fromTray(() => api.restore(p.id))} className={cn(TRAY_BUTTON, 'bg-primary text-on-primary disabled:opacity-60')}>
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
            fullOut ? 'border-l-2 border-l-danger/60 bg-tint/65' : partialOut ? 'border-l-2 border-l-gold bg-gold-soft/35' : null,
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
                <span className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-field bg-tint ring-1 ring-ink/8">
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
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="line-clamp-1 text-[14px] leading-snug font-semibold text-ink">{p.name}</span>
                    {waiting ? (
                      <StatusDot dot={PUBLISH_DOT[p.publish_status]} className="shrink-0">
                        {PUBLISH_LABEL[p.publish_status]}
                      </StatusDot>
                    ) : !p.is_active ? (
                      <span className="shrink-0 rounded-full bg-danger/10 px-1.5 py-0.5 text-[10px] leading-none font-semibold text-danger">
                        Hidden
                      </span>
                    ) : null}
                  </span>

                  {/* Line 2: SKU · Brand + MRP/DP on the same clean baseline (full priced users only) */}
                  <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs tabular-nums">
                    <span className="truncate text-muted">
                      {p.sku_code} · {formatBrandLabel(p.brand)}
                    </span>
                    {p.prices ? (
                      <span className="inline-flex min-w-0 flex-wrap items-baseline gap-x-1.5 whitespace-nowrap">
                        <span className="font-semibold text-ink">DP {formatINR(p.prices.dp, { whole: true })}</span>
                        <span className="text-muted">MRP {formatINR(p.prices.mrp, { whole: true })}</span>
                      </span>
                    ) : null}
                  </span>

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
                                className={cn('inline-flex min-w-0 items-center gap-1 text-[11px] leading-tight', vOut ? 'text-muted' : 'text-ink-2')}
                              >
                                <SwatchDot hex={v.color_hex} size="xs" />
                                <span className="max-w-[5.5rem] truncate">{v.color_name}</span>
                                {vOut ? <span className="shrink-0 text-[10px] font-semibold text-danger">Out</span> : null}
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
                                <SwatchDot hex={v.color_hex} size="sm" />
                              </span>
                            );
                          })}
                          {variants.length > 4 ? <span className="text-[11px] text-muted tabular-nums">+{variants.length - 4}</span> : null}
                          {showGaps && p.uncovered ? (
                            <span className="ml-1 truncate text-[11px] text-muted">· {p.uncovered} no photo</span>
                          ) : partialOut ? (
                            <span className="ml-1 truncate text-[11px] font-medium text-gold-ink">
                              · {variants.filter((v) => oos.has(v.id.toLowerCase())).map((v) => v.color_name).join(', ')} out
                            </span>
                          ) : null}
                        </span>
                      )
                    ) : (
                      <span className="truncate text-[11px] text-muted">
                        {p.colours} {p.colours === 1 ? 'colour' : 'colours'}
                        {showGaps && p.uncovered ? ` · ${p.uncovered} without photos` : ''}
                      </span>
                    )}
                  </span>
                  {anglesView ? (
                    <span className="text-[11px] leading-tight font-medium text-ink-2 tabular-nums">
                      {p.heroPhotoCount} of {ANGLE_TARGET} angles
                    </span>
                  ) : null}
                </span>
              </Link>

              {pickable ? (
                // Laid over the link, which stays where it is: a tap anywhere on the row ticks it and nothing moves.
                <label className="absolute inset-0 cursor-pointer has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-primary">
                  <input type="checkbox" className="sr-only" checked={selected} onChange={() => api.toggle(p.id)} aria-label={`Select ${p.name}, ${p.sku_code}`} />
                </label>
              ) : actionable ? (
                // Shown to a mouse on hover and to a keyboard on focus; a touch screen uses the swipe or Select.
                <div className="pointer-events-none absolute inset-y-0 right-1 flex items-center gap-1.5 opacity-0 transition-opacity duration-150 group-hover/row:pointer-events-auto group-hover/row:opacity-100 group-has-focus-visible/row:pointer-events-auto group-has-focus-visible/row:opacity-100">
                  {hidden ? null : (
                    <button type="button" onClick={() => api.ask(p.id, 'hide')} aria-label={`Hide ${p.name}`} className={cn(HOVER_BUTTON, 'text-ink')}>
                      <EyeOff aria-hidden className="size-4" />
                      Hide
                    </button>
                  )}
                  <button type="button" onClick={() => api.ask(p.id, 'delete')} aria-label={`Delete ${p.name}`} className={cn(HOVER_BUTTON, 'text-danger')}>
                    <Trash2 aria-hidden className="size-4" />
                    Delete
                  </button>
                </div>
              ) : null}
            </div>

            {/* One trailing column, the same width on every row. While selecting it stays in place and takes no taps. */}
            {actionable ? (
              <div data-no-swipe inert={selecting} className={cn('flex w-[4.75rem] shrink-0 flex-col items-center justify-center py-1.5 pr-2 transition-opacity', selecting && 'opacity-35')}>
                {hidden ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => api.restore(p.id)}
                    aria-label={`Restore ${p.name} to stock`}
                    className="press-sm inline-flex min-h-11 w-full items-center justify-center rounded-full bg-primary text-xs font-semibold text-on-primary transition-colors hover:bg-primary-hover disabled:opacity-50"
                  >
                    Restore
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
