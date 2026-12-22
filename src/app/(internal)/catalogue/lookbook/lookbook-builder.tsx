'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  Download,
  ImageOff,
  Loader2,
  MessageCircle,
  Plus,
  Search,
  Share2,
  UserCheck,
  Trash2,
  X,
} from 'lucide-react';
import { saveVisitInterest } from '@/app/(internal)/customers/actions';
import { showFlash } from '@/components/flash';
import { useShortlist } from '@/components/shortlist';
import { BrandBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/form';
import { runSafeAction } from '@/lib/net-action';
import { formatBrandLabel, type SearchHit } from '@/lib/catalogue-shared';
import {
  LOOKBOOK_MAX_PRODUCTS,
  whatsappLookbookHref,
  type LookbookCustomerPrefill,
  type LookbookProduct,
  type LookbookSwatch,
} from '@/lib/lookbook-shared';
import { canShareFile, fetchLookbookPdf, type LookbookPdf } from '@/lib/lookbook-client';
import { downloadBlob } from '@/lib/qr/stickers';
import type { Brand } from '@/lib/types';
import { cn } from '@/lib/utils';

type SelectedItem = {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand?: string | null;
  heroUrl: string | null;
  swatches: LookbookSwatch[];
};

type GeneratedPdf = LookbookPdf & { signature: string };

function toSelected(p: LookbookProduct): SelectedItem {
  return {
    id: p.id,
    sku_code: p.sku_code,
    name: p.name,
    brand: p.brand,
    sub_brand: p.sub_brand,
    heroUrl: p.heroUrl,
    swatches: p.swatches,
  };
}

function searchHitToSelected(h: SearchHit): SelectedItem {
  return {
    id: h.id,
    sku_code: h.sku_code,
    name: h.name,
    brand: h.brand,
    heroUrl: h.thumbUrl,
    swatches: (h.colours ?? []).map((c) => ({ name: c.color_name, hex: c.color_hex })),
  };
}

export function LookbookBuilder({
  initialProducts,
  hasUrlIds,
  hasCustomerParam,
  customerPrefill,
  suggestions,
  saveTo,
}: {
  initialProducts: LookbookProduct[];
  hasUrlIds: boolean;
  hasCustomerParam: boolean;
  customerPrefill: LookbookCustomerPrefill | null;
  suggestions: LookbookProduct[];
  /** The customer in session, when the picks can be saved to their visit. */
  saveTo: string | null;
}) {
  const router = useRouter();
  const shortlist = useShortlist();
  const [saving, startSaving] = useTransition();

  const [selected, setSelected] = useState<SelectedItem[]>(() => initialProducts.map(toSelected));
  const [customerName, setCustomerName] = useState(() => customerPrefill?.displayName ?? '');
  const [location, setLocation] = useState('');
  const [note, setNote] = useState('');

  const [q, setQ] = useState('');
  const [searching, setSearching] = useState(false);
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [closest, setClosest] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generated, setGenerated] = useState<GeneratedPdf | null>(null);

  const hydratedFromTray = useRef(false);

  // If opened without ?ids= / ?customerId= and the shortlist has items, preload them seamlessly once.
  useEffect(() => {
    if (hydratedFromTray.current || hasUrlIds || hasCustomerParam || initialProducts.length > 0) return;
    if (!shortlist || shortlist.items.length === 0) return;
    hydratedFromTray.current = true;
    const ids = shortlist.items.map((i) => i.id).slice(0, LOOKBOOK_MAX_PRODUCTS);
    setSelected(
      shortlist.items.map((i) => ({
        id: i.id,
        sku_code: i.sku_code,
        name: i.name,
        brand: i.brand,
        heroUrl: i.heroUrl,
        swatches: [],
      })),
    );
    router.replace(`/catalogue/lookbook?ids=${ids.join(',')}`);
  }, [hasUrlIds, hasCustomerParam, initialProducts.length, shortlist, router]);

  // Live product search against price-free /api/search?colours=1
  const term = q.trim();
  useEffect(() => {
    if (term.length < 2) {
      setHits([]);
      setSearching(false);
      return;
    }
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}&colours=1`, {
          signal: ctrl.signal,
          cache: 'no-store',
        });
        if (res.ok) {
          const body = (await res.json()) as { hits?: SearchHit[]; closest?: boolean };
          setHits(body.hits ?? []);
          setClosest(Boolean(body.closest));
        }
      } catch {
        /* aborted or transient offline */
      } finally {
        if (!ctrl.signal.aborted) setSearching(false);
      }
    }, 220);

    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [term]);

  const currentSignature = useMemo(
    () => JSON.stringify({ ids: selected.map((s) => s.id), customerName: customerName.trim(), location: location.trim(), note: note.trim() }),
    [selected, customerName, location, note],
  );
  const readyPdf = generated?.signature === currentSignature ? generated : null;

  const selectedIds = useMemo(() => new Set(selected.map((s) => s.id)), [selected]);
  const full = selected.length >= LOOKBOOK_MAX_PRODUCTS;

  function addItem(item: SelectedItem) {
    if (selectedIds.has(item.id)) return;
    if (selected.length >= LOOKBOOK_MAX_PRODUCTS) {
      showFlash(`Lookbook holds up to ${LOOKBOOK_MAX_PRODUCTS} pieces. Remove one first.`);
      return;
    }
    setSelected((prev) => [...prev, item]);
    setError(null);
  }

  function removeItem(id: string) {
    setSelected((prev) => prev.filter((x) => x.id !== id));
    setError(null);
  }

  function moveItem(index: number, dir: -1 | 1) {
    const nextIdx = index + dir;
    if (nextIdx < 0 || nextIdx >= selected.length) return;
    setSelected((prev) => {
      const copy = [...prev];
      const [item] = copy.splice(index, 1);
      copy.splice(nextIdx, 0, item);
      return copy;
    });
  }

  async function requestPdfBlob(): Promise<GeneratedPdf | null> {
    if (readyPdf) return readyPdf;
    if (selected.length === 0) {
      setError('Add at least 1 product to build a Lookbook PDF.');
      return null;
    }

    setBusy(true);
    setError(null);
    try {
      const created: GeneratedPdf = {
        ...(await fetchLookbookPdf({
          productIds: selected.map((s) => s.id),
          customerName: customerName.trim() || undefined,
          customerLocation: location.trim() || undefined,
          note: note.trim() || undefined,
        })),
        signature: currentSignature,
      };
      setGenerated(created);
      return created;
    } catch (e) {
      setError(!navigator.onLine ? 'You appear offline. Reconnect and try again.' : e instanceof Error && e.name !== 'TypeError' ? e.message : 'Could not reach the server to build the PDF.');
      return null;
    } finally {
      setBusy(false);
    }
  }

  function saveToCustomer() {
    setError(null);
    startSaving(async () => {
      const res = await runSafeAction(() => saveVisitInterest(selected.map((s) => s.id)));
      if (!res.ok) return setError(res.error);
      showFlash(`Saved ${res.data.saved} ${res.data.saved === 1 ? 'piece' : 'pieces'} to ${saveTo}.`);
    });
  }

  async function handleGenerateAndShare() {
    const pdf = await requestPdfBlob();
    if (!pdf) return;

    const shareData: ShareData = {
      files: [pdf.file],
      title: customerName.trim() ? `INDFURN Lookbook · ${customerName.trim()}` : 'INDFURN Furniture Lookbook',
      text: `Sharing ${selected.length} curated INDFURN ${selected.length === 1 ? 'design' : 'designs'} (specifications & finishes, price-free).`,
    };

    if (canShareFile(pdf.file)) {
      try {
        await navigator.share(shareData);
        showFlash('Lookbook PDF shared.');
        return;
      } catch (e) {
        // User cancelled the native share sheet: keep buttons ready without treating as an error
        if (e instanceof Error && e.name === 'AbortError') return;
      }
    }

    // Desktop or browsers without Web Share Level 2 file sharing: instant PDF download + WhatsApp shortcut visible below
    downloadBlob(pdf.blob, pdf.filename);
    showFlash('Lookbook PDF downloaded. Attach it in WhatsApp below.');
  }

  async function handleDownloadOnly() {
    const pdf = await requestPdfBlob();
    if (!pdf) return;
    downloadBlob(pdf.blob, pdf.filename);
    showFlash(`Downloaded ${pdf.filename}.`);
  }

  const waHref = whatsappLookbookHref({
    phone: customerPrefill?.whatsapp,
    customerName: customerName.trim() || null,
    count: selected.length,
    note: note.trim() || null,
  });

  const quickSuggestions = suggestions.filter((s) => !selectedIds.has(s.id));

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
      {/* Left column: Search + Pick products (up to 12) */}
      <section aria-labelledby="picker-h" className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-5 lg:col-span-6">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 id="picker-h" className="font-display text-xl font-bold tracking-[-0.02em] text-ink">
              1. Pick products
            </h2>
            <p className="text-xs text-muted">Search by name, code or finish (max {LOOKBOOK_MAX_PRODUCTS} pieces)</p>
          </div>
          <span className="rounded-full border border-line bg-tint px-3 py-1 text-xs font-semibold text-ink tabular-nums">
            {selected.length} / {LOOKBOOK_MAX_PRODUCTS}
          </span>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search chair, table, code…"
            aria-label="Search products to add"
            className="h-12 rounded-full pr-10 pl-11"
          />
          {q ? (
            <button
              type="button"
              onClick={() => setQ('')}
              aria-label="Clear search"
              className="absolute top-1/2 right-0.5 flex size-11 -translate-y-1/2 items-center justify-center rounded-full text-muted hover:bg-tint hover:text-ink"
            >
              <X className="size-4" />
            </button>
          ) : null}
        </div>

        {term.length >= 2 ? (
          <div className="flex flex-col gap-2">
            <p className="micro text-muted">{searching ? 'Searching…' : closest && hits.length ? `Showing closest matches for “${term}”` : `${hits.length} matching ${hits.length === 1 ? 'piece' : 'pieces'}`}</p>
            {!searching && hits.length === 0 ? (
              <p className="rounded-panel border border-dashed border-line-strong bg-paper px-4 py-6 text-center text-sm text-muted">
                No matching catalogue products for &ldquo;{term}&rdquo;.
              </p>
            ) : (
              <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-paper">
                {hits.map((h) => {
                  const added = selectedIds.has(h.id);
                  return (
                    <li key={h.id} className="flex items-center gap-3 px-3 py-2.5">
                      {h.thumbUrl ? (
                        <img src={h.thumbUrl} alt={h.name} className="size-12 shrink-0 rounded-field border border-line bg-surface object-cover object-[50%_82%]" />
                      ) : (
                        <div className="flex size-12 shrink-0 items-center justify-center rounded-field border border-line bg-tint text-muted">
                          <ImageOff className="size-4" aria-hidden />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink">{h.name}</p>
                        <p className="truncate text-xs text-muted tabular-nums">
                          {formatBrandLabel(h.brand)} · {h.sku_code}
                        </p>
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        variant={added ? 'outline' : 'default'}
                        disabled={added || full}
                        onClick={() => addItem(searchHitToSelected(h))}
                        className="shrink-0"
                      >
                        {added ? (
                          <>
                            <Check className="size-3.5" aria-hidden /> Added
                          </>
                        ) : (
                          <>
                            <Plus className="size-3.5" aria-hidden /> Add
                          </>
                        )}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : quickSuggestions.length > 0 ? (
          <div className="flex flex-col gap-2">
            <p className="micro flex items-center gap-1.5 text-muted">
              Recent catalogue picks
            </p>
            <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-paper">
              {quickSuggestions.slice(0, 6).map((p) => (
                <li key={p.id} className="flex items-center gap-3 px-3 py-2.5">
                  {p.heroUrl ? (
                    <img src={p.heroUrl} alt={p.name} className="size-12 shrink-0 rounded-field border border-line bg-surface object-cover object-[50%_82%]" />
                  ) : (
                    <div className="flex size-12 shrink-0 items-center justify-center rounded-field border border-line bg-tint text-muted">
                      <ImageOff className="size-4" aria-hidden />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-ink">{p.name}</p>
                    <p className="truncate text-xs text-muted tabular-nums">
                      {formatBrandLabel(p.brand)} · {p.sku_code}
                      {p.swatches.length ? ` · ${p.swatches.length} ${p.swatches.length === 1 ? 'finish' : 'finishes'}` : ''}
                    </p>
                  </div>
                  <Button type="button" size="sm" variant="outline" disabled={full} onClick={() => addItem(toSelected(p))} className="shrink-0">
                    <Plus className="size-3.5" aria-hidden /> Add
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </section>

      {/* Right column: Selected Shortlist + Customer Details + Share PDF */}
      <section aria-labelledby="shortlist-h" className="flex flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-5 lg:col-span-6">
        <div className="flex items-center justify-between gap-2 border-b border-line pb-3">
          <div>
            <h2 id="shortlist-h" className="font-display text-xl font-bold tracking-[-0.02em] text-ink">
              2. Chosen pieces ({selected.length})
            </h2>
            <p className="text-xs text-muted">Two pieces per A4 page</p>
          </div>
          {selected.length > 0 ? (
            <button
              type="button"
              onClick={() => setSelected([])}
              className="inline-flex h-11 items-center gap-1 rounded-full px-3 text-xs font-medium text-muted transition-colors hover:bg-tint hover:text-danger"
            >
              <Trash2 className="size-3.5" aria-hidden /> Clear all
            </button>
          ) : null}
        </div>

        {selected.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-panel border border-dashed border-line-strong bg-paper px-4 py-10 text-center">
            <BookOpen className="size-6 text-muted" strokeWidth={1.6} aria-hidden />
            <p className="font-semibold text-ink">Your Lookbook shortlist is empty</p>
            <p className="max-w-xs text-xs text-muted">
              Search or tap <span className="font-semibold text-ink">Add</span> from recent pieces on the left, or browse the{' '}
              <Link href="/catalogue" className="font-semibold text-primary underline underline-offset-4">
                catalogue
              </Link>
              .
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-line overflow-hidden rounded-panel border border-line bg-paper">
            {selected.map((item, idx) => (
              <li key={item.id} className="flex items-center gap-3 px-3 py-2.5">
                <span className="w-5 shrink-0 text-center text-xs font-bold text-muted tabular-nums">{idx + 1}</span>
                {item.heroUrl ? (
                  <img src={item.heroUrl} alt={item.name} className="size-12 shrink-0 rounded-field border border-line bg-surface object-cover object-[50%_82%]" />
                ) : (
                  <div className="flex size-12 shrink-0 items-center justify-center rounded-field border border-line bg-tint text-muted">
                    <ImageOff className="size-4" aria-hidden />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <BrandBadge brand={item.brand} subBrand={item.sub_brand ?? null} />
                    <span className="truncate text-sm font-semibold text-ink">{item.name}</span>
                  </div>
                  <p className="mt-0.5 truncate text-xs text-muted tabular-nums">
                    {item.sku_code}
                    {item.swatches.length ? ` · ${item.swatches.slice(0, 3).map((s) => s.name).join(', ')}${item.swatches.length > 3 ? ` +${item.swatches.length - 3}` : ''}` : ''}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => moveItem(idx, -1)}
                    aria-label={`Move ${item.name} up`}
                    className="flex h-11 w-9 items-center justify-center rounded-full text-muted sm:w-11 transition-colors hover:bg-surface hover:text-ink disabled:opacity-30"
                  >
                    <ArrowUp className="size-4" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === selected.length - 1}
                    onClick={() => moveItem(idx, 1)}
                    aria-label={`Move ${item.name} down`}
                    className="flex h-11 w-9 items-center justify-center rounded-full text-muted sm:w-11 transition-colors hover:bg-surface hover:text-ink disabled:opacity-30"
                  >
                    <ArrowDown className="size-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeItem(item.id)}
                    aria-label={`Remove ${item.name}`}
                    className="flex h-11 w-9 items-center justify-center rounded-full text-muted sm:w-11 transition-colors hover:bg-surface hover:text-danger"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}

        <div className="flex flex-col gap-3 border-t border-line pt-4">
          <Field label="Prepared for (Customer / Firm name)" hint="Shown on the Lookbook masthead · optional">
            <Input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value.slice(0, 100))}
              placeholder="e.g. Aravind Nair / Studio Terra"
              className="h-11"
            />
          </Field>
          <Field label="Location (optional)" hint="Printed under the name on the cover">
            <Input name="lookbook-location" value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="e.g. Kochi" autoComplete="off" className="h-11" />
          </Field>
          <Field label="Personal note (optional)" hint="Never include pricing here">
            <Textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value.slice(0, 300).replaceAll('₹', ''))}
              placeholder="Shortlisted pieces from our discussion. Happy to confirm finishes and a formal quote."
            />
          </Field>
        </div>

        {error ? (
          <p role="alert" className="rounded-panel border border-danger/30 bg-danger/[0.08] px-3.5 py-2.5 text-sm text-danger">
            {error}
          </p>
        ) : null}

        <div className="flex flex-col gap-2.5">
          <Button type="button" disabled={busy || selected.length === 0} onClick={() => void handleGenerateAndShare()} className="h-12 w-full text-[15px] font-semibold">
            {busy ? (
              <>
                <Loader2 className="size-4 animate-spin" aria-hidden /> Preparing Lookbook PDF…
              </>
            ) : (
              <>
                <Share2 className="size-4" aria-hidden /> Share lookbook PDF
              </>
            )}
          </Button>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <Button type="button" variant="outline" disabled={busy || selected.length === 0} onClick={() => void handleDownloadOnly()} className={cn('h-11')}>
              <Download className="size-4" aria-hidden /> Download PDF
            </Button>
            <a
              href={selected.length > 0 ? waHref : '#'}
              target="_blank"
              rel="noopener noreferrer"
              aria-disabled={selected.length === 0}
              onClick={(e) => {
                if (selected.length === 0) e.preventDefault();
              }}
              className={cn(
                'press inline-flex h-11 items-center justify-center gap-2 rounded-full border border-line-strong bg-surface px-4 text-sm font-semibold text-ink transition-colors hover:border-primary hover:bg-tint/50',
                selected.length === 0 && 'pointer-events-none opacity-45',
              )}
            >
              <MessageCircle className="size-4 text-ok" aria-hidden /> Open WhatsApp
            </a>
          </div>
          {saveTo ? (
            <Button type="button" variant="outline" disabled={saving || selected.length === 0} onClick={saveToCustomer} className="h-11">
              {saving ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <UserCheck className="size-4 shrink-0" aria-hidden />}
              <span className="truncate">Save to {saveTo}</span>
            </Button>
          ) : null}
          {readyPdf ? (
            <p className="text-center text-xs font-medium text-ok">
              {readyPdf.filename} is ready ({Math.max(1, Math.round(readyPdf.blob.size / 1024))} KB · price-free).
            </p>
          ) : null}
        </div>
      </section>
    </div>
  );
}
