'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  CalendarX,
  Camera,
  Check,
  Film,
  Loader2,
  Minus,
  Package,
  Plus,
  QrCode,
  Search,
  SearchX,
  Truck,
  X,
} from 'lucide-react';
import { getBrowserClient } from '@/lib/supabase/client';
import {
  CLAIM_BUCKET,
  CLAIM_TYPES,
  CLAIM_TYPE_LABEL,
  CLAIM_VIDEO_ACCEPT,
  CLAIM_VIDEO_BUCKET,
  MAX_CLAIM_PHOTOS,
  checkClaimVideo,
  type ClaimCursor,
  type ClaimSearchInput,
  type ClaimType,
  type ClaimableOrder,
  type ClaimableOrderItem,
} from '@/lib/validation/claim';
import { Alert } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorNotice } from '@/components/ui/notice';
import { SkeletonRows } from '@/components/ui/skeleton';
import { DraftRestoredNote, useFormDraft } from '@/components/draft-keeper';
import { useBusyLabel, uploadPhaseLabel, type UploadPhase } from '@/lib/use-slow-status';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/form';
import { cn } from '@/lib/utils';
import { fetchJson } from '@/lib/net';
import { createClaim, discardClaimPhotos, discardClaimVideo } from '../actions';

const SCAN_FOR_CLAIM = '/scan?then=claim';
const fmtDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

type Props = {
  userId: string;
  recentIsLimited: boolean;
  activeCustomer: { id: string; name: string } | null;
  initialSku: string | null;
  initialOrderId: string | null;
  initialOrders: ClaimableOrder[];
  initialCursor: ClaimCursor | null;
};

const DATE_CHIPS = [
  { days: 7, label: 'Last 7 days' },
  { days: 30, label: 'Last 30 days' },
  { days: 0, label: 'Any date' },
] as const;

/** First day of the range as YYYY-MM-DD in India, counting today. */
const daysAgo = (days: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(Date.now() - (days - 1) * 86_400_000));

/** One box for everything: a 10-digit mobile goes as `mobile` (matched exactly, never echoed back), anything else as `q`. */
function searchParamsFor(query: string, customerId: string | undefined, sku: string | null, days: number): ClaimSearchInput {
  const text = query.trim();
  const digits = text.replace(/\s+/g, '').replace(/^\+91/, '');
  const isMobile = /^[6-9]\d{9}$/.test(digits);
  return {
    ...(isMobile ? { mobile: digits } : text.length >= 2 ? { q: text } : {}),
    ...(customerId ? { customerId } : {}),
    ...(sku ? { sku } : {}),
    ...(days ? { from: daysAgo(days) } : {}),
  };
}

async function fileToWebp(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (bitmap) {
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(bitmap, 0, 0, w, h);
      bitmap.close();
      const blob = await new Promise<Blob | null>((res) => canvas.toBlob((b) => res(b), 'image/webp', 0.84));
      if (blob) return blob;
    } else {
      bitmap.close();
    }
  }
  return file;
}

export function ClaimForm({ userId, recentIsLimited, activeCustomer, initialSku, initialOrderId, initialOrders, initialCursor }: Props) {
  const router = useRouter();
  const [supabase] = useState(() => getBrowserClient());

  const [query, setQuery] = useState('');
  const [customer, setCustomer] = useState(activeCustomer);
  const [skuFilter, setSkuFilter] = useState<string | null>(initialSku);
  const [days, setDays] = useState(0);
  const [orders, setOrders] = useState<ClaimableOrder[]>(initialOrders);
  const [nextCursor, setNextCursor] = useState<ClaimCursor | null>(initialCursor);
  const [ordersBusy, setOrdersBusy] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);

  const preOrder = initialOrders.length === 1 && (initialOrderId || initialSku) ? initialOrders[0] : (initialOrders.find((o) => o.order_id === initialOrderId) ?? null);
  // The chosen order is kept itself, so a later search never drops it from under the form.
  const [selectedOrder, setSelectedOrder] = useState<ClaimableOrder | null>(preOrder);

  const preItem = preOrder && preOrder.items.length === 1 ? preOrder.items[0] : null;
  const [selectedItemId, setSelectedItemId] = useState<string | null>(preItem?.order_item_id ?? null);
  const selectedItem: ClaimableOrderItem | null = selectedOrder?.items.find((i) => i.order_item_id === selectedItemId) ?? null;

  const [quantity, setQuantity] = useState(1);
  const [claimType, setClaimType] = useState<ClaimType | null>(null);
  const [notes, setNotes] = useState('');

  const [photos, setPhotos] = useState<{ path: string; preview: string }[]>([]);
  const [photoPhase, setPhotoPhase] = useState<UploadPhase>({ kind: 'idle' });
  const photoBusy = photoPhase.kind !== 'idle';
  const [video, setVideo] = useState<{ path: string; preview: string; name: string } | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Per-step problems from the last submit, shown under each step (aria-describedby) and cleared as each is fixed. */
  const [fieldErrors, setFieldErrors] = useState<Partial<Record<'order' | 'item' | 'type' | 'photos', string>>>({});
  const [pending, start] = useTransition();
  const submitLabel = useBusyLabel(pending, 'Submitting claim…', 'Submit claim');
  const videoLabel = useBusyLabel(videoBusy, 'Uploading video…', 'Add video');

  // Reason and notes survive an idle lock for the same person (never photos: those are uploaded files).
  const draft = useFormDraft('/claims/new', { claim_type: claimType ?? '', notes }, (d) => {
    if (typeof d.claim_type === 'string' && (CLAIM_TYPES as readonly string[]).includes(d.claim_type)) setClaimType(d.claim_type as ClaimType);
    if (typeof d.notes === 'string') setNotes(d.notes);
  });
  const [draftNote, setDraftNote] = useState(true);

  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  const params = searchParamsFor(query, customer?.id, skuFilter, days);
  const paramsKey = JSON.stringify(params);
  const searching = Boolean(params.q || params.mobile || params.customerId || params.sku);
  const sequence = useRef(0);
  // The server already ran the first search.
  const lastKey = useRef(paramsKey);

  async function load(body: ClaimSearchInput, append: boolean) {
    const mine = ++sequence.current;
    setOrdersBusy(true);
    setSearchError(null);
    try {
      const res = await fetchJson('/api/claims/eligible-orders', { method: 'POST', headers: { 'content-type': 'application/json', 'x-idempotent': '1' }, body: JSON.stringify(body) });
      const d = (await res.json().catch(() => ({}))) as { error?: string; orders?: ClaimableOrder[]; nextCursor?: ClaimCursor | null };
      if (mine !== sequence.current) return; // a newer search has started
      if (!res.ok || !d.orders) {
        setSearchError(d.error ?? 'Could not load orders. Try again.');
        return;
      }
      const found = d.orders;
      setOrders((prev) => (append ? [...prev, ...found] : found));
      setNextCursor(d.nextCursor ?? null);
    } catch {
      if (mine === sequence.current) setSearchError('No connection. Try again.');
    } finally {
      if (mine === sequence.current) setOrdersBusy(false);
    }
  }

  useEffect(() => {
    if (paramsKey === lastKey.current) return;
    const t = setTimeout(() => {
      lastKey.current = paramsKey;
      void load(JSON.parse(paramsKey) as ClaimSearchInput, false);
    }, 250);
    return () => clearTimeout(t);
  }, [paramsKey]);

  const clearField = (k: keyof typeof fieldErrors) => setFieldErrors((f) => (f[k] ? { ...f, [k]: undefined } : f));

  function pickOrder(order: ClaimableOrder) {
    clearField('order');
    if (order.items.length === 1) clearField('item');
    setSelectedOrder(order);
    setSelectedItemId(order.items.length === 1 ? order.items[0].order_item_id : null);
    setQuantity(1);
    setError(null);
  }

  function pickItem(item: ClaimableOrderItem) {
    clearField('item');
    setSelectedItemId(item.order_item_id);
    setQuantity(1);
    setError(null);
  }

  async function onPickPhotos(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_CLAIM_PHOTOS - photos.length;
    if (room <= 0) return;
    setError(null);
    clearField('photos');
    const picked = Array.from(files).slice(0, room);
    let done = 0;
    try {
      for (const [i, file] of picked.entries()) {
        setPhotoPhase({ kind: 'preparing', index: i + 1, total: picked.length });
        const blob = await fileToWebp(file);
        setPhotoPhase({ kind: 'uploading', percent: (i / picked.length) * 100, index: i + 1, total: picked.length });
        const path = `claims/${userId}/${crypto.randomUUID()}.webp`;
        const { error: upErr } = await supabase.storage.from(CLAIM_BUCKET).upload(path, blob, { contentType: 'image/webp' });
        if (upErr) throw new Error('upload');
        // Each photo shows as soon as it is stored, so a dropped connection keeps the ones already sent.
        setPhotos((prev) => [...prev, { path, preview: URL.createObjectURL(blob) }]);
        done++;
      }
    } catch {
      setError(
        navigator.onLine
          ? `Photo ${done + 1} of ${picked.length} did not upload: the server did not accept it. Tap Add photo to try that one again.`
          : `Photo ${done + 1} of ${picked.length} did not upload because the connection dropped. Reconnect, then tap Add photo again.`,
      );
    } finally {
      setPhotoPhase({ kind: 'idle' });
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  }

  function removePhoto(path: string) {
    setPhotos((prev) => {
      const target = prev.find((p) => p.path === path);
      if (target) URL.revokeObjectURL(target.preview);
      return prev.filter((p) => p.path !== path);
    });
    void discardClaimPhotos([path]);
  }

  async function onPickVideo(files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    const check = checkClaimVideo(file);
    if (!check.ok) {
      setError(check.error);
      if (videoInputRef.current) videoInputRef.current.value = '';
      return;
    }
    setVideoBusy(true);
    setError(null);
    try {
      const prevPath = video?.path;
      const path = `claims/${userId}/${crypto.randomUUID()}.${check.ext}`;
      const { error: upErr } = await supabase.storage.from(CLAIM_VIDEO_BUCKET).upload(path, file, { contentType: check.type });
      if (upErr) throw new Error('upload');
      if (video) URL.revokeObjectURL(video.preview);
      setVideo({ path, preview: URL.createObjectURL(file), name: file.name });
      if (prevPath) void discardClaimVideo(prevPath);
    } catch (e) {
      void e;
      setError(navigator.onLine ? 'The video did not upload: the server did not accept it. Try again, or submit with photos only.' : 'The video did not upload because the connection dropped. Reconnect and add it again, or submit with photos only.');
    } finally {
      setVideoBusy(false);
      if (videoInputRef.current) videoInputRef.current.value = '';
    }
  }

  function removeVideo() {
    if (!video) return;
    const p = video.path;
    URL.revokeObjectURL(video.preview);
    setVideo(null);
    void discardClaimVideo(p);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const problems: typeof fieldErrors = {};
    if (!selectedOrder) problems.order = 'Pick the delivered order this item came on (search by PI number, customer or mobile, or scan the item).';
    else if (!selectedItem) problems.item = 'Tap the item from this order that is damaged or being returned.';
    if (!claimType) problems.type = 'Choose what happened to the item.';
    if (photos.length === 0) problems.photos = 'Add at least one photo that shows the damage or the issue.';
    setFieldErrors(problems);
    const first = (['order', 'item', 'type', 'photos'] as const).find((k) => problems[k]);
    if (first || !selectedOrder || !selectedItem || !claimType) {
      const el = document.getElementById(`claim-${first ?? 'order'}`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      el?.focus({ preventScroll: true });
      return;
    }

    start(async () => {
      const res = await createClaim({
        order_id: selectedOrder.order_id,
        order_item_id: selectedItem.order_item_id,
        quantity,
        customer_id: selectedOrder.customer_id,
        sku: selectedItem.variant_sku,
        claim_type: claimType,
        notes,
        photos: photos.map((p) => p.path),
        ...(video ? { video_path: video.path } : {}),
      });
      if (!res.ok) {
        setError(res.error);
        return;
      }
      draft.done();
      router.push(res.id ? `/claims?logged=${encodeURIComponent(res.id)}` : '/claims?logged=1');
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {/* Step 1: 2-Way Delivered Order Selector */}
      <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="micro text-muted">Step 1</p>
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Select a delivered order</h2>
          </div>
          <Link href={SCAN_FOR_CLAIM} className={buttonVariants({ variant: 'outline' })}>
            <QrCode className="size-4" aria-hidden /> Scan item QR
          </Link>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            type="search"
            name="claim_search"
            autoComplete="off"
            maxLength={60}
            enterKeyHint="search"
            id="claim-order"
            aria-invalid={fieldErrors.order ? true : undefined}
            aria-describedby={fieldErrors.order ? 'claim-order-error' : undefined}
            aria-label="Search delivered orders by PI number, customer, mobile or product"
            placeholder="PI number, customer, mobile or product"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.preventDefault(); // searching is live; Enter must not submit the claim
            }}
            className="pl-10"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="radiogroup" aria-label="Delivery date" className="flex flex-wrap gap-2">
            {DATE_CHIPS.map((c) => (
              <button
                key={c.days}
                type="button"
                role="radio"
                aria-checked={days === c.days}
                onClick={() => setDays(c.days)}
                className={cn(
                  'press h-11 rounded-full border px-4 text-[13px] font-medium',
                  days === c.days ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink',
                )}
              >
                {c.label}
              </button>
            ))}
          </div>
          {customer ? <FilterChip label={`For ${customer.name}`} removeLabel="Show all customers" onRemove={() => setCustomer(null)} /> : null}
          {skuFilter ? <FilterChip label={`SKU ${skuFilter}`} removeLabel="Show all products" onRemove={() => setSkuFilter(null)} /> : null}
        </div>

        {fieldErrors.order ? (
          <p id="claim-order-error" className="text-sm font-medium text-danger">
            {fieldErrors.order}
          </p>
        ) : null}
        <div className="flex flex-col gap-2" aria-busy={ordersBusy}>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold text-ink">{searching ? 'Results' : 'Recent'}</h3>
            {ordersBusy && orders.length ? <span className="text-xs text-muted" role="status">Updating…</span> : null}
          </div>
          {searchError ? (
            <ErrorNotice title="Delivered orders could not load" onRetry={() => void load(params, false)}>
              {searchError === 'No connection. Try again.' ? 'The connection dropped. Reconnect, then tap Retry.' : searchError}
            </ErrorNotice>
          ) : null}
          {ordersBusy && orders.length === 0 ? (
            <SkeletonRows count={3} thumb={false} label="Searching delivered orders" className="rounded-panel border border-line" />
          ) : orders.length === 0 && !searchError ? (
            !searching && !days && recentIsLimited ? (
              <p role="status" className="rounded-panel border border-dashed border-line-strong px-4 py-5 text-sm text-muted">
                Search or scan to find older orders. Recent shows the last 14 days.
              </p>
            ) : (
              <EmptyState
                compact
                icon={<SearchX />}
                className="rounded-panel border border-dashed border-line-strong"
                title={query.trim() ? `No delivered orders match “${query.trim()}”.` : 'No delivered orders match these filters.'}
                actions={
                  <>
                    {days ? (
                      <Button type="button" variant="outline" size="sm" className="hit-44" onClick={() => setDays(0)}>
                        <CalendarX aria-hidden /> Reset date filter
                      </Button>
                    ) : null}
                    <Link href={SCAN_FOR_CLAIM} className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'hit-44')}>
                      <QrCode aria-hidden /> Scan product QR
                    </Link>
                  </>
                }
              >
                Try the PI number (for example PI-2026-0012), the product SKU, or the customer&apos;s full 10-digit mobile. Only locked PIs marked delivered can be claimed.
              </EmptyState>
            )
          ) : (
            <ul className="flex flex-col gap-2">
              {orders.map((ord) => {
                const active = selectedOrder?.order_id === ord.order_id;
                const custLabel = ord.business_name ? `${ord.business_name} (${ord.customer_name})` : ord.customer_name;
                return (
                  <li key={ord.order_id}>
                    <button
                      type="button"
                      data-claim-order
                      aria-pressed={active}
                      onClick={() => pickOrder(ord)}
                      className={cn(
                        'flex w-full flex-col gap-1.5 rounded-panel border p-3.5 text-left transition-colors',
                        active ? 'border-primary bg-primary/[0.06] ring-1 ring-primary' : 'border-line bg-paper hover:border-line-strong hover:bg-tint/40',
                      )}
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold tracking-[0.02em] text-ink tabular-nums" translate="no">
                          {ord.doc_number}
                        </span>
                        <span className="inline-flex items-center gap-1 rounded-full border border-ok/30 bg-ok/[0.08] px-2.5 py-0.5 text-xs font-medium text-ok">
                          <Truck className="size-3" aria-hidden /> Delivered {fmtDate.format(new Date(ord.delivered_at))}
                        </span>
                      </span>
                      <span className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                        <span className="min-w-0 font-medium break-words text-ink-2">{custLabel}</span>
                        <span className="tabular-nums">
                          {ord.items.length} {ord.items.length === 1 ? 'item' : 'items'}
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {nextCursor ? (
            <Button type="button" variant="outline" className="self-center" disabled={ordersBusy} onClick={() => void load({ ...params, cursor: nextCursor }, true)}>
              Load more
            </Button>
          ) : null}
        </div>
      </section>

      {/* Step 2: Select Item & Claimed Qty from that Delivered Order */}
      {selectedOrder ? (
        <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="micro text-muted">Step 2</p>
              <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Pick Item from {selectedOrder.doc_number}</h2>
            </div>
            <p className="text-xs text-muted">
              Customer: <span className="font-semibold text-ink">{selectedOrder.business_name || selectedOrder.customer_name}</span>
            </p>
          </div>

          {fieldErrors.item ? (
            <p id="claim-item-error" className="text-sm font-medium text-danger">
              {fieldErrors.item}
            </p>
          ) : null}
          <ul id="claim-item" tabIndex={-1} aria-describedby={fieldErrors.item ? 'claim-item-error' : undefined} className="grid gap-2.5 outline-none sm:grid-cols-2">
            {selectedOrder.items.map((item) => {
              const active = selectedItem?.order_item_id === item.order_item_id;
              return (
                <li key={item.order_item_id}>
                  <button
                    type="button"
                    onClick={() => pickItem(item)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-panel border p-3 text-left transition-colors',
                      active ? 'border-primary bg-primary/[0.07] ring-1 ring-primary' : 'border-line bg-paper hover:border-line-strong',
                    )}
                  >
                    {item.image_url ? (
                      <img src={item.image_url} alt={item.product_name} className="size-14 shrink-0 rounded-card border border-line object-cover" />
                    ) : (
                      <div className="flex size-14 shrink-0 items-center justify-center rounded-card border border-line bg-tint text-muted">
                        <Package className="size-5" aria-hidden />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink">{item.product_name}</p>
                      <p className="mt-0.5 truncate text-xs text-muted">
                        {item.color_name ? `${item.color_name} · ` : ''}
                        <span className="tabular-nums tracking-[0.04em]">{item.variant_sku}</span>
                      </p>
                      <p className="mt-1 text-xs font-medium text-ink-2 tabular-nums">Delivered qty: {item.quantity}</p>
                    </div>
                    {active ? <Check className="size-4 shrink-0 text-primary" aria-hidden /> : null}
                  </button>
                </li>
              );
            })}
          </ul>

          {selectedItem ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-panel border border-line bg-tint/35 px-4 py-3">
              <div>
                <p className="text-sm font-semibold text-ink">Claimed quantity</p>
                <p className="text-xs text-muted tabular-nums">Maximum {selectedItem.quantity} delivered</p>
              </div>
              <div className="inline-flex items-center rounded-full border border-line-strong bg-surface" role="group" aria-label="Claimed quantity">
                <button
                  type="button"
                  aria-label="Decrease quantity"
                  disabled={quantity <= 1}
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  className="flex size-10 items-center justify-center rounded-full transition-colors hover:bg-tint disabled:opacity-35"
                >
                  <Minus className="size-4" />
                </button>
                <span className="w-10 text-center text-sm font-semibold tabular-nums text-ink">{quantity}</span>
                <button
                  type="button"
                  aria-label="Increase quantity"
                  disabled={quantity >= selectedItem.quantity}
                  onClick={() => setQuantity((q) => Math.min(selectedItem.quantity, q + 1))}
                  className="flex size-10 items-center justify-center rounded-full transition-colors hover:bg-tint disabled:opacity-35"
                >
                  <Plus className="size-4" />
                </button>
              </div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Step 3: Issue Type & Notes */}
      <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6">
        <div>
          <p className="micro text-muted">Step 3</p>
          <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">What happened?</h2>
        </div>

        {draft.restored && draftNote ? (
          <DraftRestoredNote
            onDiscard={() => {
              draft.discard();
              setClaimType(null);
              setNotes('');
            }}
            onDismiss={() => setDraftNote(false)}
          />
        ) : null}
        <div
          id="claim-type"
          tabIndex={-1}
          role="radiogroup"
          aria-label="Claim reason"
          aria-invalid={fieldErrors.type ? true : undefined}
          aria-describedby={fieldErrors.type ? 'claim-type-error' : undefined}
          className="grid gap-2.5 outline-none sm:grid-cols-2"
        >
          {CLAIM_TYPES.map((t) => {
            const checked = claimType === t;
            return (
              <label
                key={t}
                className={cn(
                  'flex cursor-pointer flex-col gap-1 rounded-panel border p-3.5 transition-colors',
                  checked ? 'border-primary bg-primary text-on-primary' : 'border-line bg-paper text-ink hover:border-line-strong',
                )}
              >
                <input
                  type="radio"
                  name="claim_type"
                  value={t}
                  checked={checked}
                  onChange={() => {
                    setClaimType(t);
                    clearField('type');
                  }}
                  className="sr-only"
                />
                <span className="font-semibold">{CLAIM_TYPE_LABEL[t].label}</span>
                <span className={cn('text-xs leading-relaxed', checked ? 'text-on-primary/80' : 'text-muted')}>{CLAIM_TYPE_LABEL[t].hint}</span>
              </label>
            );
          })}
        </div>

        {fieldErrors.type ? (
          <p id="claim-type-error" className="-mt-2 text-sm font-medium text-danger">
            {fieldErrors.type}
          </p>
        ) : null}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="claim-notes" className="text-xs font-semibold text-ink-2">
            Notes (optional)
          </label>
          <Textarea
            id="claim-notes"
            rows={3}
            maxLength={1000}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Describe the scratch, broken leg, or missing hardware…"
          />
        </div>
      </section>

      {/* Step 4: Photos & Optional Video */}
      <section className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-6">
        <div>
          <p className="micro text-muted">Step 4</p>
          <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Photos and an optional video</h2>
          <p className="mt-0.5 text-xs text-muted">Add 1 to {MAX_CLAIM_PHOTOS} photos (auto-compressed). Optional clip up to 15 MB.</p>
        </div>

        <div id="claim-photos" tabIndex={-1} aria-describedby={fieldErrors.photos ? 'claim-photos-error' : undefined} className="flex flex-wrap gap-3 outline-none">
          {photos.map((p, idx) => (
            <div key={p.path} className="relative size-24 overflow-hidden rounded-panel border border-line bg-paper">
              <img src={p.preview} alt={`Claim photo ${idx + 1}`} className="size-full object-cover" />
              <button
                type="button"
                aria-label={`Remove photo ${idx + 1}`}
                onClick={() => removePhoto(p.path)}
                className="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-ink/80 text-paper"
              >
                <X className="size-3.5" />
              </button>
            </div>
          ))}
          {photos.length < MAX_CLAIM_PHOTOS ? (
            <label className="flex size-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-panel border border-dashed border-line-strong bg-paper text-xs font-medium text-muted transition-colors hover:border-primary hover:text-ink">
              <Camera className="size-5" />
              <span>Add photo</span>
              <input
                ref={photoInputRef}
                type="file"
                accept="image/*"
                multiple
                disabled={photoBusy}
                onChange={(e) => void onPickPhotos(e.target.files)}
                className="sr-only"
              />
            </label>
          ) : null}
        </div>

        {photoBusy ? (
          <p role="status" className="text-sm font-medium text-ink-2 tabular-nums">
            {uploadPhaseLabel(photoPhase)}
          </p>
        ) : null}
        {fieldErrors.photos ? (
          <p id="claim-photos-error" className="text-sm font-medium text-danger">
            {fieldErrors.photos}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          {video ? (
            <div className="flex w-full flex-col gap-2 rounded-panel border border-line bg-paper p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-ink">{video.name}</span>
                <button type="button" onClick={removeVideo} className="font-semibold text-danger">
                  Remove video
                </button>
              </div>
              <video src={video.preview} controls playsInline preload="metadata" className="max-h-48 w-full rounded-card bg-tint" />
            </div>
          ) : (
            <label className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'cursor-pointer')}>
              {videoBusy ? <Loader2 className="size-4 animate-spin" /> : <Film className="size-4" />}
              <span>{videoLabel}</span>
              <input
                ref={videoInputRef}
                type="file"
                accept={CLAIM_VIDEO_ACCEPT}
                disabled={videoBusy}
                onChange={(e) => void onPickVideo(e.target.files)}
                className="sr-only"
              />
            </label>
          )}
        </div>
      </section>

      {error ? (
        <Alert tone="error" className="flex items-center gap-2">
          <AlertCircle className="size-4 shrink-0" aria-hidden />
          <span>{error}</span>
        </Alert>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Link href="/claims" className={buttonVariants({ variant: 'ghost' })}>
          Cancel
        </Link>
        <Button type="submit" disabled={pending || photoBusy || videoBusy} aria-live="polite">
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** A filter that is on, with its own way off (44px). */
function FilterChip({ label, removeLabel, onRemove }: { label: string; removeLabel: string; onRemove: () => void }) {
  return (
    <span className="inline-flex h-11 max-w-full items-center rounded-full border border-primary/35 bg-primary/[0.06] pl-4 text-[13px] font-medium text-ink">
      <span className="truncate">{label}</span>
      <button type="button" aria-label={removeLabel} onClick={onRemove} className="press flex size-11 shrink-0 items-center justify-center rounded-full text-muted hover:text-ink">
        <X className="size-3.5" aria-hidden />
      </button>
    </span>
  );
}
