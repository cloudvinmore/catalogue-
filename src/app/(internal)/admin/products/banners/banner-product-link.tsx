'use client';

import { useEffect, useRef, useState } from 'react';
import { ChevronRight, ImageOff, Link2, Loader2, Search, X } from 'lucide-react';
import { FloatingDialog } from '@/components/floating-dialog';
import { TRAY } from '@/components/ui/pill-styles';
import { BRAND_VIEW_LABEL, brandsForView, formatBrandLabel, type BrandView, type SearchHit } from '@/lib/catalogue-shared';
import { fetchJson } from '@/lib/net';
import { OFFLINE_ERROR } from '@/lib/net-action';
import { cn } from '@/lib/utils';
import type { BannerSlideItem } from './banner-manager';

type Found = { q: string; hits: SearchHit[] } | null;
type LinkTarget = 'brand' | 'promotions' | 'product';

/**
 * Tap destination for the chosen slide: Brand catalogue | Promotions catalogue | Specific product.
 * Uses the app's own price-free product search, so an editor without prices never receives one.
 */
export function BannerProductLink({
  view,
  slide,
  disabled,
  onLink,
}: {
  view: BrandView;
  slide: BannerSlideItem;
  disabled: boolean;
  /** Saves; resolves to what went wrong, or null. */
  onLink: (target: LinkTarget, sku: string | null, thumbUrl?: string | null) => Promise<string | null>;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found>(null);
  const [searching, setSearching] = useState(false);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

  const term = q.trim();
  const brands = brandsForView(view);
  const kind = view === 'BOTH' ? '' : `${BRAND_VIEW_LABEL[view]} `;
  const activeTarget: LinkTarget = slide.productSku ? 'product' : slide.linkTarget === 'promotions' ? 'promotions' : 'brand';

  useEffect(() => {
    const run = ++asked.current;
    if (!open || term.length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await fetchJson('/api/search', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-idempotent': '1' }, body: JSON.stringify({ q: term, more: true }) });
        const body = (await res.json().catch(() => ({}))) as { hits?: SearchHit[]; error?: string };
        if (run !== asked.current) return;
        if (!res.ok) setError(body.error ?? 'Unable to search. Please try again.');
        else {
          setError(null);
          const filtered = (body.hits ?? []).filter((h) => (view === 'PROMO' ? h.isPromo === true : !h.isPromo && brandsForView(view).includes(h.brand)));
          setFound({ q: term, hits: filtered });
        }
      } catch {
        if (run === asked.current) setError(OFFLINE_ERROR);
      }
      if (run === asked.current) setSearching(false);
    }, 220);
    return () => window.clearTimeout(t);
  }, [term, open, view]);

  const startPicker = () => {
    setQ('');
    setFound(null);
    setError(null);
    setOpen(true);
  };

  async function choose(target: LinkTarget, sku: string | null, thumbUrl?: string | null) {
    if (saving) return;
    setSaving(sku ?? target);
    setError(null);
    const problem = await onLink(target, sku, thumbUrl);
    setSaving(null);
    if (problem) setError(problem);
    else setOpen(false);
  }

  const linked = slide.productSku;
  const hits = term.length >= 2 ? (found?.hits ?? []) : [];
  const targetOptions: { key: LinkTarget; label: string }[] =
    view === 'PROMO'
      ? [
          { key: 'brand', label: 'Promotions catalogue' },
          { key: 'product', label: 'Specific product' },
        ]
      : [
          { key: 'brand', label: view === 'BOTH' ? 'Brand catalogue' : `${BRAND_VIEW_LABEL[view]} catalogue` },
          { key: 'promotions', label: 'Promotions catalogue' },
          { key: 'product', label: 'Specific product' },
        ];

  return (
    <div className="flex flex-col gap-2.5 border-t border-line pt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-medium text-ink-2">On tap, open</span>
        <div role="group" aria-label="Slide tap destination" className={cn('no-scrollbar flex max-w-full gap-0.5 overflow-x-auto', TRAY)}>
          {targetOptions.map((opt) => {
            const on = activeTarget === opt.key;
            return (
              <button
                key={opt.key}
                type="button"
                aria-pressed={on}
                disabled={disabled || saving !== null}
                onClick={() => {
                  if (opt.key === 'product') startPicker();
                  else if (!on) void choose(opt.key, null);
                }}
                className={cn(
                  'press-sm hit-44 inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3 text-xs font-semibold whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
                  on ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
                )}
              >
                {saving === opt.key ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : null}
                {opt.label}
              </button>
            );
          })}
        </div>
      </div>

      {activeTarget === 'promotions' ? (
        <p className="rounded-panel bg-gold-soft/55 px-3.5 py-2.5 text-[13px] text-pretty text-gold-ink">
          Tapping this slide opens <span className="font-semibold">Promotions</span> directly (falls back to the main catalogue if Promotions is off).
        </p>
      ) : activeTarget === 'product' || linked ? (
        <div className="flex min-w-0 items-stretch overflow-hidden rounded-card border border-line bg-surface">
          <button
            type="button"
            aria-haspopup="dialog"
            disabled={disabled || saving !== null}
            onClick={startPicker}
            className="press-sm flex min-h-14 min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
          >
            {linked ? (
              <span className="grid size-11 shrink-0 place-items-center overflow-hidden rounded-tag bg-tint ring-1 ring-ink/10">
                {slide.productThumbUrl ? (
                  <img src={slide.productThumbUrl} alt="" width={88} height={88} className="size-full object-cover" />
                ) : (
                  <ImageOff aria-hidden className="size-4 text-muted" />
                )}
              </span>
            ) : (
              <Link2 aria-hidden className="size-5 shrink-0 text-ink-2" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-xs font-medium text-muted">Linked product</span>
              <span className="block truncate text-[15px] font-semibold text-ink">{slide.productLabel ?? 'Linked product'}</span>
              <span translate="no" className="block truncate text-xs text-muted tabular-nums">
                {linked}
              </span>
            </span>
            <ChevronRight aria-hidden className="size-4 shrink-0 text-muted" />
          </button>
          {linked ? (
            <button
              type="button"
              aria-label={`Remove the link to ${slide.productLabel ?? linked}`}
              disabled={disabled || saving !== null}
              onClick={() => void choose('brand', null)}
              className="press-sm flex w-12 shrink-0 items-center justify-center border-l border-line text-muted transition-colors hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
            >
              {saving === 'brand' ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <X className="size-4" aria-hidden />}
            </button>
          ) : null}
        </div>
      ) : null}

      {linked ? <p className="px-1 text-xs text-pretty text-muted">Anyone who cannot open this product, or if it is hidden, goes to the catalogue instead.</p> : null}
      {error && !open ? (
        <p role="alert" className="px-1 text-xs font-medium text-danger">
          {error}
        </p>
      ) : null}

      <FloatingDialog open={open} onClose={() => setOpen(false)} title="Link to product" note={`Search ${kind}products by name or code.`} size="lg" mobileFullScreen busy={saving !== null}>
        <div className="flex flex-col gap-3">
          <label className="flex h-12 items-center gap-2.5 rounded-field border border-line-strong bg-surface px-3.5 focus-within:border-primary focus-within:ring-1 focus-within:ring-primary">
            <Search aria-hidden className="size-4 shrink-0 text-muted" />
            <span className="sr-only">Product name or code</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} maxLength={60} autoComplete="off" enterKeyHint="search" placeholder="Name or code" className="h-full min-w-0 flex-1 bg-transparent text-base text-ink outline-none placeholder:text-muted" />
            {searching ? <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-muted" /> : null}
          </label>
          {error ? (
            <p role="alert" className="text-[13px] font-medium text-danger">
              {error}
            </p>
          ) : null}
          {hits.length ? (
            <ul className="flex flex-col divide-y divide-line">
              {hits.map((h) => (
                <li key={h.id}>
                  <button
                    type="button"
                    disabled={saving !== null}
                    onClick={() => void choose('product', h.sku_code, h.thumbUrl)}
                    className="press-sm flex min-h-16 w-full items-center gap-3 rounded-tag px-1 py-2 text-left hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
                  >
                    <span className="size-12 shrink-0 overflow-hidden rounded-tag bg-tint">{h.thumbUrl ? <img src={h.thumbUrl} alt="" width={96} height={96} className="size-full object-cover" /> : null}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[15px] font-medium text-ink">{h.name}</span>
                      <span translate="no" className="block truncate text-[13px] text-muted">
                        <span className="text-[13px] tabular-nums">{h.sku_code}</span>
                        {brands.length > 1 || view === 'PROMO' ? ` · ${formatBrandLabel(h.brand)}` : null}
                      </span>
                    </span>
                    {saving === h.sku_code ? <Loader2 aria-hidden className="size-4 shrink-0 animate-spin text-muted" /> : linked === h.sku_code ? <span className="shrink-0 text-xs font-semibold text-ok">Linked</span> : null}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className={cn('py-6 text-center text-sm text-muted', error && 'hidden')}>
              {term.length < 2 ? 'Type at least two letters.' : found?.q === term && !searching ? `No ${kind}products match “${term}”.` : 'Searching…'}
            </p>
          )}
        </div>
      </FloatingDialog>
    </div>
  );
}
