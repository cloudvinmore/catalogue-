'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  Camera,
  Check,
  Film,
  Loader2,
  Minus,
  Package,
  Plus,
  QrCode,
  Search,
  Truck,
  UserCheck,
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
  type ClaimType,
  type ClaimableOrder,
  type ClaimableOrderItem,
} from '@/lib/validation/claim';
import { Alert } from '@/components/ui/card';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/form';
import { cn } from '@/lib/utils';
import { createClaim, discardClaimPhotos, discardClaimVideo } from '../actions';

const SCAN_FOR_CLAIM = '/scan?then=claim';
const fmtDate = new Intl.DateTimeFormat('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });

export type ClaimCustomerHit = {
  id: string;
  name: string;
  business: string | null;
  mobile: string;
};

type Props = {
  userId: string;
  canPickCustomer: boolean;
  initialMode: 'customer' | 'all';
  initialCustomer: ClaimCustomerHit | null;
  initialOrderId: string | null;
  initialSku: string | null;
  initialOrders: ClaimableOrder[];
};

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

export function ClaimForm({
  userId,
  canPickCustomer,
  initialMode,
  initialCustomer,
  initialOrderId,
  initialSku,
  initialOrders,
}: Props) {
  const router = useRouter();
  const [supabase] = useState(() => getBrowserClient());

  const [mode, setMode] = useState<'customer' | 'all'>(initialMode);
  const [customer, setCustomer] = useState<ClaimCustomerHit | null>(initialCustomer);
  const [custQuery, setCustQuery] = useState('');
  const [custHits, setCustHits] = useState<ClaimCustomerHit[]>([]);
  const [custBusy, setCustBusy] = useState(false);

  const [orderSearch, setOrderSearch] = useState('');
  const [skuFilter, setSkuFilter] = useState<string | null>(initialSku);
  const [orders, setOrders] = useState<ClaimableOrder[]>(initialOrders);
  const [ordersBusy, setOrdersBusy] = useState(false);

  const preOrder = (initialOrderId ? initialOrders.find((o) => o.order_id === initialOrderId) : null) ?? (initialOrders.length === 1 && (initialOrderId || initialSku) ? initialOrders[0] : null);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(preOrder?.order_id ?? null);
  const selectedOrder = orders.find((o) => o.order_id === selectedOrderId) ?? (preOrder?.order_id === selectedOrderId ? preOrder : null);

  const preItem = preOrder && preOrder.items.length === 1 ? preOrder.items[0] : null;
  const [selectedItemId, setSelectedItemId] = useState<string | null>(preItem?.order_item_id ?? null);
  const selectedItem: ClaimableOrderItem | null = selectedOrder?.items.find((i) => i.order_item_id === selectedItemId) ?? null;

  const [quantity, setQuantity] = useState(1);
  const [claimType, setClaimType] = useState<ClaimType | null>(null);
  const [notes, setNotes] = useState('');

  const [photos, setPhotos] = useState<{ path: string; preview: string }[]>([]);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [video, setVideo] = useState<{ path: string; preview: string; name: string } | null>(null);
  const [videoBusy, setVideoBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const photoInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);

  // Sync customer search hits for Sales/Admin "By Customer" mode
  useEffect(() => {
    if (!canPickCustomer || mode !== 'customer') return;
    const trimmed = custQuery.trim();
    if (trimmed.length < 2) {
      setCustHits([]);
      return;
    }
    const t = setTimeout(async () => {
      setCustBusy(true);
      try {
        const res = await fetch('/api/customers/search', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ q: trimmed }),
        });
        const d = await res.json().catch(() => ({}));
        setCustHits(Array.isArray(d.results) ? d.results : []);
      } finally {
        setCustBusy(false);
      }
    }, 200);
    return () => clearTimeout(t);
  }, [canPickCustomer, custQuery, mode]);

  // Helper to fetch eligible delivered orders from /api/claims/eligible-orders
  async function loadEligibleOrders(opts: { customerId?: string | null; q?: string | null; sku?: string | null }) {
    setOrdersBusy(true);
    setError(null);
    try {
      const p = new URLSearchParams();
      if (opts.customerId) p.set('customerId', opts.customerId);
      if (opts.q?.trim()) p.set('q', opts.q.trim());
      if (opts.sku?.trim()) p.set('sku', opts.sku.trim());
      const res = await fetch(`/api/claims/eligible-orders?${p.toString()}`);
      const d = await res.json().catch(() => ({}));
      if (res.ok && Array.isArray(d.orders)) {
        setOrders(d.orders as ClaimableOrder[]);
      } else {
        setOrders([]);
        if (d.error) setError(d.error);
      }
    } finally {
      setOrdersBusy(false);
    }
  }

  // Search/filter delivered orders automatically in "All Delivered Orders" mode
  const didMountAllRef = useRef(false);
  useEffect(() => {
    if (mode !== 'all') return;
    if (!didMountAllRef.current) {
      didMountAllRef.current = true;
      return;
    }
    const t = setTimeout(() => {
      void loadEligibleOrders({ q: orderSearch, sku: skuFilter });
    }, 220);
    return () => clearTimeout(t);
  }, [mode, orderSearch, skuFilter]);

  function switchMode(next: 'customer' | 'all') {
    setMode(next);
    setError(null);
    setSelectedOrderId(null);
    setSelectedItemId(null);
    setQuantity(1);
    if (next === 'customer') {
      if (customer) {
        void loadEligibleOrders({ customerId: customer.id });
      } else {
        setOrders([]);
      }
    } else {
      void loadEligibleOrders({ q: orderSearch, sku: skuFilter });
    }
  }

  function pickCustomer(c: ClaimCustomerHit) {
    setCustomer(c);
    setCustQuery('');
    setCustHits([]);
    setSelectedOrderId(null);
    setSelectedItemId(null);
    setQuantity(1);
    void loadEligibleOrders({ customerId: c.id });
  }

  function clearCustomer() {
    setCustomer(null);
    setSelectedOrderId(null);
    setSelectedItemId(null);
    setQuantity(1);
    setOrders([]);
  }

  function pickOrder(order: ClaimableOrder) {
    setSelectedOrderId(order.order_id);
    // Auto-fill matching customer when selecting from All Delivered Orders
    setCustomer({
      id: order.customer_id,
      name: order.customer_name,
      business: order.business_name,
      mobile: '',
    });
    if (order.items.length === 1) {
      setSelectedItemId(order.items[0].order_item_id);
      setQuantity(1);
    } else {
      setSelectedItemId(null);
      setQuantity(1);
    }
    setError(null);
  }

  function pickItem(item: ClaimableOrderItem) {
    setSelectedItemId(item.order_item_id);
    setQuantity(1);
    setError(null);
  }

  async function onPickPhotos(files: FileList | null) {
    if (!files?.length) return;
    const room = MAX_CLAIM_PHOTOS - photos.length;
    if (room <= 0) return;
    setPhotoBusy(true);
    setError(null);
    try {
      const added: { path: string; preview: string }[] = [];
      for (const file of Array.from(files).slice(0, room)) {
        const blob = await fileToWebp(file);
        const path = `claims/${userId}/${crypto.randomUUID()}.webp`;
        const { error: upErr } = await supabase.storage.from(CLAIM_BUCKET).upload(path, blob, { contentType: 'image/webp' });
        if (upErr) throw new Error(upErr.message);
        added.push({ path, preview: URL.createObjectURL(blob) });
      }
      setPhotos((prev) => [...prev, ...added]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload photo.');
    } finally {
      setPhotoBusy(false);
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
      if (upErr) throw new Error(upErr.message);
      if (video) URL.revokeObjectURL(video.preview);
      setVideo({ path, preview: URL.createObjectURL(file), name: file.name });
      if (prevPath) void discardClaimVideo(prevPath);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not upload video.');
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
    if (!selectedOrder) return setError('Select a delivered order first.');
    if (!selectedItem) return setError('Select the delivered item from that order.');
    if (!claimType) return setError('Choose what happened to the item.');
    if (photos.length === 0) return setError('Add at least one photo of the damage or issue.');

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
      router.push('/claims?logged=1');
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      {/* Step 1: 2-Way Delivered Order Selector */}
      <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="micro text-muted">Step 1</p>
            <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Select a delivered order</h2>
          </div>
          <Link href={SCAN_FOR_CLAIM} className={buttonVariants({ variant: 'outline' })}>
            <QrCode className="size-4" aria-hidden /> Scan item QR
          </Link>
        </div>

        {/* Mode toggle when staff can browse customers directly */}
        {canPickCustomer ? (
          <div role="tablist" aria-label="Order lookup mode" className="grid grid-cols-2 gap-1.5 rounded-full border border-line bg-tint/60 p-1">
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'customer'}
              onClick={() => switchMode('customer')}
              className={cn(
                'min-h-10 rounded-full px-3 py-2 text-xs font-semibold transition-colors sm:text-sm',
                mode === 'customer' ? 'bg-primary text-on-primary shadow-sm' : 'text-ink-2 hover:text-ink',
              )}
            >
              By customer
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'all'}
              onClick={() => switchMode('all')}
              className={cn(
                'min-h-10 rounded-full px-3 py-2 text-xs font-semibold transition-colors sm:text-sm',
                mode === 'all' ? 'bg-primary text-on-primary shadow-sm' : 'text-ink-2 hover:text-ink',
              )}
            >
              All delivered orders
            </button>
          </div>
        ) : null}

        {/* SKU scan badge if filtered by ?sku= */}
        {skuFilter ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/[0.06] px-3.5 py-2.5 text-sm">
            <p className="text-ink">
              Showing delivered orders with SKU <span className="font-semibold tracking-[0.04em] tabular-nums">{skuFilter}</span>
            </p>
            <button
              type="button"
              onClick={() => {
                setSkuFilter(null);
                setSelectedOrderId(null);
                setSelectedItemId(null);
                void loadEligibleOrders({ customerId: mode === 'customer' ? customer?.id : null, q: orderSearch });
              }}
              className="text-xs font-semibold text-primary underline underline-offset-4"
            >
              Show all items
            </button>
          </div>
        ) : null}

        {/* Flow 1: By Customer */}
        {canPickCustomer && mode === 'customer' ? (
          <div className="flex flex-col gap-3">
            {customer ? (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line-strong bg-tint/40 px-4 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 text-xs font-semibold text-ok">
                    <UserCheck className="size-3.5" aria-hidden /> Customer selected
                  </p>
                  <p className="mt-0.5 truncate font-semibold text-ink">{customer.business || customer.name}</p>
                  {customer.business ? <p className="text-xs text-muted">{customer.name}</p> : null}
                </div>
                <Button type="button" variant="ghost" size="sm" onClick={clearCustomer}>
                  Change customer
                </Button>
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                <label htmlFor="claim-customer-search" className="text-xs font-semibold text-ink-2">
                  Find customer or business
                </label>
                <div className="relative">
                  <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
                  <Input
                    id="claim-customer-search"
                    value={custQuery}
                    onChange={(e) => setCustQuery(e.target.value)}
                    placeholder="Type customer name, business or mobile…"
                    className="pl-10"
                  />
                </div>
                {custBusy ? <p className="text-xs text-muted">Searching customers…</p> : null}
                {custHits.length > 0 ? (
                  <ul className="divide-y divide-line overflow-hidden rounded-xl border border-line bg-paper">
                    {custHits.map((c) => (
                      <li key={c.id}>
                        <button
                          type="button"
                          onClick={() => pickCustomer(c)}
                          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-tint/60"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-semibold text-ink">{c.business || c.name}</p>
                            <p className="truncate text-xs text-muted">
                              {c.business ? `${c.name} · ` : ''}
                              {c.mobile}
                            </p>
                          </div>
                          <span className="shrink-0 text-xs font-semibold text-primary">Select</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : custQuery.trim().length >= 2 && !custBusy ? (
                  <p className="text-xs text-muted">No matching customers found.</p>
                ) : null}
              </div>
            )}
          </div>
        ) : null}

        {/* Flow 2: All Delivered Orders Search */}
        {mode === 'all' ? (
          <div className="flex flex-col gap-2">
            <label htmlFor="claim-order-search" className="text-xs font-semibold text-ink-2">
              Search delivered PI orders (PI number, customer, product or SKU)
            </label>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                id="claim-order-search"
                value={orderSearch}
                onChange={(e) => setOrderSearch(e.target.value)}
                placeholder="Type PI-2026, customer name, or furniture SKU…"
                className="pl-10"
              />
            </div>
          </div>
        ) : null}

        {/* Delivered Orders List */}
        {(mode === 'all' || customer) && (
          <div className="flex flex-col gap-2">
            {ordersBusy ? (
              <div className="flex items-center gap-2 py-4 text-sm text-muted">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Loading delivered orders…
              </div>
            ) : orders.length === 0 ? (
              <Alert>
                <span className="font-semibold text-ink">No eligible delivered orders found.</span>{' '}
                {mode === 'customer' && customer
                  ? `${customer.business || customer.name} has no PIs marked as delivered yet.`
                  : skuFilter
                    ? `No delivered PI contains SKU ${skuFilter}.`
                    : 'Only locked PI orders marked delivered are eligible for claims.'}
              </Alert>
            ) : (
              <ul className="flex flex-col gap-2">
                {orders.map((ord) => {
                  const active = selectedOrder?.order_id === ord.order_id;
                  const custLabel = ord.business_name ? `${ord.business_name} (${ord.customer_name})` : ord.customer_name;
                  return (
                    <li key={ord.order_id}>
                      <button
                        type="button"
                        onClick={() => pickOrder(ord)}
                        className={cn(
                          'flex w-full flex-col gap-1.5 rounded-xl border p-3.5 text-left transition-colors',
                          active ? 'border-primary bg-primary/[0.06] ring-1 ring-primary' : 'border-line bg-paper hover:border-line-strong hover:bg-tint/40',
                        )}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold tracking-[0.02em] text-ink tabular-nums">{ord.doc_number}</span>
                          <span className="inline-flex items-center gap-1 rounded-full border border-ok/30 bg-ok/[0.08] px-2.5 py-0.5 text-xs font-medium text-ok">
                            <Truck className="size-3" aria-hidden /> Delivered · {fmtDate.format(new Date(ord.delivered_at))}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                          <span className="font-medium text-ink-2">{custLabel}</span>
                          <span className="tabular-nums">
                            {ord.items.length} {ord.items.length === 1 ? 'item' : 'items'}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </section>

      {/* Step 2: Select Item & Claimed Qty from that Delivered Order */}
      {selectedOrder ? (
        <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-6">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <p className="micro text-muted">Step 2</p>
              <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Pick Item from {selectedOrder.doc_number}</h2>
            </div>
            <p className="text-xs text-muted">
              Customer: <span className="font-semibold text-ink">{selectedOrder.business_name || selectedOrder.customer_name}</span>
            </p>
          </div>

          <ul className="grid gap-2.5 sm:grid-cols-2">
            {selectedOrder.items.map((item) => {
              const active = selectedItem?.order_item_id === item.order_item_id;
              return (
                <li key={item.order_item_id}>
                  <button
                    type="button"
                    onClick={() => pickItem(item)}
                    className={cn(
                      'flex w-full items-center gap-3 rounded-xl border p-3 text-left transition-colors',
                      active ? 'border-primary bg-primary/[0.07] ring-1 ring-primary' : 'border-line bg-paper hover:border-line-strong',
                    )}
                  >
                    {item.image_url ? (
                      <img src={item.image_url} alt={item.product_name} className="size-14 shrink-0 rounded-lg border border-line object-cover" />
                    ) : (
                      <div className="flex size-14 shrink-0 items-center justify-center rounded-lg border border-line bg-tint text-muted">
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
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-tint/35 px-4 py-3">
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
      <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-6">
        <div>
          <p className="micro text-muted">Step 3</p>
          <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">What happened?</h2>
        </div>

        <div role="radiogroup" aria-label="Claim reason" className="grid gap-2.5 sm:grid-cols-2">
          {CLAIM_TYPES.map((t) => {
            const checked = claimType === t;
            return (
              <label
                key={t}
                className={cn(
                  'flex cursor-pointer flex-col gap-1 rounded-xl border p-3.5 transition-colors',
                  checked ? 'border-primary bg-primary text-on-primary' : 'border-line bg-paper text-ink hover:border-line-strong',
                )}
              >
                <input type="radio" name="claim_type" value={t} checked={checked} onChange={() => setClaimType(t)} className="sr-only" />
                <span className="font-semibold">{CLAIM_TYPE_LABEL[t].label}</span>
                <span className={cn('text-xs leading-relaxed', checked ? 'text-on-primary/80' : 'text-muted')}>{CLAIM_TYPE_LABEL[t].hint}</span>
              </label>
            );
          })}
        </div>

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
      <section className="flex flex-col gap-4 rounded-2xl border border-line bg-surface p-4 sm:p-6">
        <div>
          <p className="micro text-muted">Step 4</p>
          <h2 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">Photos and an optional video</h2>
          <p className="mt-0.5 text-xs text-muted">Add 1 to {MAX_CLAIM_PHOTOS} photos (auto-compressed). Optional clip up to 15 MB.</p>
        </div>

        <div className="flex flex-wrap gap-3">
          {photos.map((p, idx) => (
            <div key={p.path} className="relative size-24 overflow-hidden rounded-xl border border-line bg-paper">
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
            <label className="flex size-24 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-line-strong bg-paper text-xs font-medium text-muted transition-colors hover:border-primary hover:text-ink">
              {photoBusy ? <Loader2 className="size-5 animate-spin" /> : <Camera className="size-5" />}
              <span>{photoBusy ? 'Adding…' : 'Add photo'}</span>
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

        <div className="flex flex-wrap items-center gap-3 border-t border-line pt-3">
          {video ? (
            <div className="flex w-full flex-col gap-2 rounded-xl border border-line bg-paper p-3">
              <div className="flex items-center justify-between gap-2 text-xs">
                <span className="truncate font-medium text-ink">{video.name}</span>
                <button type="button" onClick={removeVideo} className="font-semibold text-danger">
                  Remove video
                </button>
              </div>
              <video src={video.preview} controls playsInline preload="metadata" className="max-h-48 w-full rounded-lg bg-tint" />
            </div>
          ) : (
            <label className={cn(buttonVariants({ variant: 'outline', size: 'sm' }), 'cursor-pointer')}>
              {videoBusy ? <Loader2 className="size-4 animate-spin" /> : <Film className="size-4" />}
              <span>{videoBusy ? 'Uploading video…' : 'Add video'}</span>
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
        <Button type="submit" disabled={pending || photoBusy || videoBusy || !selectedOrder || !selectedItem}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : null}
          Submit claim
        </Button>
      </div>
    </form>
  );
}
