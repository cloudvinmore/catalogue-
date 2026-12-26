'use client';

import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import Link from '@/components/app-link';
import { loadShortlistDetails } from '@/app/(internal)/catalogue/actions';
import { QtyStepper } from '@/components/dealer/qty-stepper';
import { SendLookbook } from '@/components/send-lookbook';
import { Sheet } from '@/components/sheet';
import { compareHref, lookbookHref, useShortlist, type ShortlistRights } from '@/components/shortlist';
import { MakeQuotation } from '@/components/shortlist-quote';
import { buttonVariants } from '@/components/ui/button';
import { ColourSwatch } from '@/components/ui/colour-swatch';
import { Select } from '@/components/ui/form';
import { formatBrandLabel, type ShortlistDetail, type ShortlistDetails, type ShortlistItem } from '@/lib/catalogue-shared';
import { formatRupees } from '@/lib/money';
import { runSafeAction } from '@/lib/net-action';
import { MAX_COMPARE } from '@/lib/shortlist-storage';
import { cn } from '@/lib/utils';

/** The colour a piece will be quoted in: the one chosen, else the first that can be ordered. */
const colourOf = (item: ShortlistItem, detail: ShortlistDetail | undefined) =>
  detail?.colours.find((c) => c.id === item.variantId) ?? detail?.colours.find((c) => !c.unavailable) ?? detail?.colours[0];

/**
 * The shortlist, open: colour and quantity of each piece, a lookbook to send, and Create quotation. Colours, stock and this
 * viewer's own prices are read when it opens and never stored; without price rights there is no figure anywhere on it.
 */
export function ShortlistSheet({ canQuote, customerName }: ShortlistRights) {
  const list = useShortlist()!;
  const { items, reviewing } = list;
  const [details, setDetails] = useState<ShortlistDetails | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const ids = items.map((i) => i.id);
  const key = ids.join(',');

  useEffect(() => {
    if (!reviewing) return setChoosing(false);
    let live = true;
    // Without an answer the list still works: quantities and colours are then set on the draft.
    void runSafeAction(() => loadShortlistDetails(key.split(','))).then((res) => live && res.ok && setDetails(res.data));
    return () => {
      live = false;
    };
  }, [reviewing, key]);

  const rows = items.map((item) => {
    const detail = details?.items.find((d) => d.id === item.id);
    const colour = colourOf(item, detail);
    return { item, detail, colour, qty: item.qty ?? detail?.startQty ?? 1 };
  });
  // What is on screen is what is quoted.
  const quoted: ShortlistItem[] = rows.map(({ item, detail, colour, qty }) => ({ ...item, ...(colour ? { variantId: colour.id } : {}), ...(detail ? { qty } : {}) }));
  const orderable = rows.filter((r) => r.colour && !r.colour.unavailable);
  const priced = orderable.filter((r) => r.colour?.price !== undefined);
  const subtotal = priced.reduce((sum, r) => sum + r.colour!.price! * r.qty, 0);
  const pieces = rows.reduce((sum, r) => sum + r.qty, 0);
  const close = () => list.review(false);
  const quiet = 'press-sm inline-flex min-h-11 items-center rounded-full px-3 text-sm font-semibold text-ink-2 transition-colors hover:bg-tint hover:text-ink';

  return (
    <Sheet
      open={reviewing}
      onClose={close}
      focusField={false}
      title={choosing ? 'Compare products' : 'Shortlist'}
      note={choosing ? `Select up to ${MAX_COMPARE} products.` : (customerName ?? undefined)}
      className="lg:w-[34rem]"
      footer={
        choosing ? (
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setChoosing(false)} className={buttonVariants({ variant: 'outline', size: 'lg' })}>
              Cancel
            </button>
            {picked.length > 1 ? (
              <Link href={compareHref(picked)} onClick={close} className={buttonVariants({ size: 'lg' })}>
                Compare {picked.length}
              </Link>
            ) : (
              <button type="button" disabled className={buttonVariants({ size: 'lg' })}>
                Compare
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 sm:grid-cols-2">
              <Link href={lookbookHref(ids)} onClick={close} className={cn(buttonVariants({ variant: 'outline' }), 'px-4')}>
                Lookbook PDF
              </Link>
              <SendLookbook productIds={ids} customerName={customerName} label="Share via WhatsApp" />
            </div>
            {canQuote ? (
              <div className="flex items-center justify-between gap-4 border-t border-line pt-3">
                <p className="min-w-0">
                  {details?.basis && priced.length ? (
                    <>
                      <span className="block text-[13px] text-muted">Subtotal, {details.basis === 'MRP' ? 'GST included' : 'before GST'}</span>
                      <span className="block truncate text-lg leading-tight font-bold text-ink tabular-nums">{formatRupees(subtotal)}</span>
                    </>
                  ) : (
                    <span className="block text-sm font-semibold text-ink tabular-nums">
                      {pieces} {pieces === 1 ? 'piece' : 'pieces'}
                    </span>
                  )}
                </p>
                <div className="shrink-0">
                  <MakeQuotation items={quoted} customerName={customerName} />
                </div>
              </div>
            ) : null}
          </div>
        )
      }
    >
      {choosing ? null : (
        <div className="-my-2 flex items-center justify-between gap-2">
          <p className="text-sm text-muted tabular-nums">
            {items.length} {items.length === 1 ? 'product' : 'products'}
          </p>
          <div className="-mr-3 flex">
            {items.length > MAX_COMPARE ? (
              <button
                type="button"
                onClick={() => {
                  setPicked([]);
                  setChoosing(true);
                }}
                className={quiet}
              >
                Compare
              </button>
            ) : items.length > 1 ? (
              <Link href={compareHref(ids)} onClick={close} className={quiet}>
                Compare
              </Link>
            ) : null}
            <button type="button" onClick={list.clear} className={quiet}>
              Clear all
            </button>
          </div>
        </div>
      )}
      <ul className="-mt-1 divide-y divide-line border-y border-line">
        {rows.map(({ item, detail, colour, qty }) => {
          const on = picked.includes(item.id);
          const photo = colour?.image ?? item.heroUrl;
          const name = (
            <>
              <span className="line-clamp-2 text-[15px] leading-snug font-semibold text-ink">{item.name}</span>
              <span className="mt-0.5 block truncate text-[13px] text-muted" translate="no">
                {formatBrandLabel(item.brand)} · {item.sku_code}
              </span>
            </>
          );
          const thumb = <span className="size-16 shrink-0 overflow-hidden rounded-field bg-tint">{photo ? <img src={photo} alt="" loading="lazy" decoding="async" className="size-full object-cover object-[50%_82%]" /> : null}</span>;
          if (choosing) {
            return (
              <li key={item.id}>
                <label className="flex cursor-pointer items-center gap-3 py-3">
                  {thumb}
                  <span className="min-w-0 flex-1">{name}</span>
                  <input
                    type="checkbox"
                    checked={on}
                    disabled={!on && picked.length >= MAX_COMPARE}
                    onChange={() => setPicked(on ? picked.filter((x) => x !== item.id) : [...picked, item.id])}
                    className="mr-2 size-5 shrink-0 accent-[var(--primary)]"
                  />
                </label>
              </li>
            );
          }
          return (
            <li key={item.id} className="flex flex-col gap-3 py-4">
              <div className="flex items-start gap-3">
                <Link href={`/products/${item.id}`} onClick={close} className="flex min-w-0 flex-1 items-center gap-3">
                  {thumb}
                  <span className="min-w-0 flex-1">{name}</span>
                </Link>
                <button type="button" onClick={() => list.remove(item.id)} aria-label={`Remove ${item.name}`} className="press-sm -mr-2 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink">
                  <X className="size-4" aria-hidden />
                </button>
              </div>
              {detail && colour ? (
                <>
                  <div className="flex items-center gap-2">
                    <div className="relative min-w-0 flex-1">
                      <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center">
                        <ColourSwatch hex={colour.hex} unavailable={colour.unavailable} size="chip" />
                      </span>
                      <Select aria-label={`Colour of ${item.name}`} value={colour.id} onChange={(e) => list.update(item.id, { variantId: e.target.value, qty: item.qty })} className="truncate pl-10 text-base">
                        {detail.colours.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                            {c.unavailable ? ' (unavailable)' : ''}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <QtyStepper qty={qty} name={item.name} onChange={(n) => list.update(item.id, { variantId: item.variantId, qty: n })} />
                  </div>
                  {colour.unavailable ? (
                    <p className="text-sm text-danger">Currently unavailable</p>
                  ) : colour.price !== undefined ? (
                    <p className="flex items-baseline justify-between gap-3 tabular-nums">
                      <span className="text-[13px] text-muted">{formatRupees(colour.price)} each</span>
                      <span className="text-[15px] font-semibold text-ink">{formatRupees(colour.price * qty)}</span>
                    </p>
                  ) : null}
                </>
              ) : null}
            </li>
          );
        })}
      </ul>
    </Sheet>
  );
}
