'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Camera, ImageOff, Loader2, ScanLine, Search, Trash2, Video } from 'lucide-react';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { formatBrandLabel, type SearchColour, type SearchHit } from '@/lib/catalogue-shared';
import type { Brand } from '@/lib/types';
import {
  CLAIM_BUCKET,
  CLAIM_TYPES,
  CLAIM_TYPE_LABEL,
  CLAIM_VIDEO_ACCEPT,
  CLAIM_VIDEO_BUCKET,
  MAX_CLAIM_PHOTOS,
  checkClaimVideo,
  newClaimSchema,
  type ClaimType,
} from '@/lib/validation/claim';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';
import { cn } from '@/lib/utils';
import { createClaim, discardClaimPhotos, discardClaimVideo } from '../actions';

/** The product the claim is about, from a scanned sticker (server) or the name picker (search). Price-free. */
export type ClaimProduct = {
  id: string;
  name: string;
  sku_code: string;
  brand: Brand;
  thumbUrl: string | null;
  colours: SearchColour[];
  /** The colour SKU tapped (or scanned); null until chosen. */
  colourSku: string | null;
};

type Photo = { path: string; preview: string; kb: number };
type Clip = { path: string; preview: string; bytes: number };
type PickedCustomer = { id: string; name: string };

const SCAN_FOR_CLAIM = '/scan?then=claim';
const mb = (bytes: number) => `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function ClaimForm({
  userId,
  initialSku,
  product,
  canSearch = true,
  canLinkCustomer = false,
  defaultCustomer = null,
}: {
  userId: string;
  /** A scanned or typed SKU that matched no product (shown in the SKU box with a hint). */
  initialSku: string;
  product: ClaimProduct | null;
  /** Name search and scanning need view_catalogue; without it only the SKU box is offered. */
  canSearch?: boolean;
  canLinkCustomer?: boolean;
  defaultCustomer?: PickedCustomer | null;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const videoRef = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<ClaimProduct | null>(product);
  const [typing, setTyping] = useState(!canSearch || !!initialSku); // type the SKU instead of finding the product by name
  const [sku, setSku] = useState(initialSku);
  const [claimType, setClaimType] = useState<ClaimType | null>(null);
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [clip, setClip] = useState<Clip | null>(null);
  const [uploading, setUploading] = useState<string | null>(null);
  const [clipBusy, setClipBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [customer, setCustomer] = useState<PickedCustomer | null>(defaultCustomer);
  const [saving, startSave] = useTransition();

  async function addPhotos(files: FileList) {
    setError(null);
    const room = MAX_CLAIM_PHOTOS - photos.length;
    const list = Array.from(files).filter((f) => f.type.startsWith('image/')).slice(0, room);
    const supabase = getBrowserClient();
    for (const [i, file] of list.entries()) {
      setUploading(`Preparing photo ${i + 1} of ${list.length}…`);
      try {
        const blob = await compressToWebp(file);
        const path = `claims/${userId}/${crypto.randomUUID()}.webp`;
        setUploading(`Uploading photo ${i + 1} of ${list.length}…`);
        const { error: upErr } = await supabase.storage.from(CLAIM_BUCKET).upload(path, blob, { contentType: 'image/webp', upsert: false });
        if (upErr) throw upErr;
        setPhotos((prev) => [...prev, { path, preview: URL.createObjectURL(blob), kb: Math.round(blob.size / 1024) }]);
      } catch (e) {
        setError(`Photo ${i + 1} did not upload: ${e instanceof Error ? e.message : 'check the connection and try again'}.`);
      }
    }
    setUploading(null);
    if (fileRef.current) fileRef.current.value = '';
  }

  function removePhoto(path: string) {
    setPhotos((prev) => prev.filter((p) => p.path !== path));
    void discardClaimPhotos([path]);
  }

  /** One short clip, checked here (type, size) and again by Storage and the server. Uploaded as recorded: no re-encoding. */
  async function addClip(file: File) {
    setError(null);
    const check = checkClaimVideo(file);
    if (videoRef.current) videoRef.current.value = '';
    if (!check.ok) return setError(check.error);
    const path = `claims/${userId}/${crypto.randomUUID()}.${check.ext}`;
    setClipBusy(`Uploading ${mb(file.size)}…`);
    try {
      const { error: upErr } = await getBrowserClient().storage.from(CLAIM_VIDEO_BUCKET).upload(path, file, { contentType: check.type, upsert: false });
      if (upErr) throw upErr;
      setClip({ path, preview: URL.createObjectURL(file), bytes: file.size });
    } catch (e) {
      setError(`The video did not upload: ${e instanceof Error ? e.message : 'check the connection and try again'}.`);
    } finally {
      setClipBusy(null);
    }
  }

  function removeClip() {
    if (!clip) return;
    URL.revokeObjectURL(clip.preview);
    setClip(null);
    void discardClaimVideo(clip.path);
  }

  function submit() {
    setError(null);
    if (!typing && !picked) return setError(canSearch ? 'Find the product by name, or scan its sticker.' : 'Type the product or colour SKU.');
    if (!typing && picked && !picked.colourSku && picked.colours.length > 1) return setError('Tap the colour of the damaged item.');
    const chosenSku = typing ? sku : (picked!.colourSku ?? picked!.sku_code);
    const parsed = newClaimSchema.safeParse({
      sku: chosenSku,
      claim_type: claimType ?? undefined,
      notes,
      photos: photos.map((p) => p.path),
      video_path: clip?.path,
      customer_id: canLinkCustomer ? customer?.id : undefined,
    });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the form.');
    startSave(async () => {
      const res = await createClaim(parsed.data);
      if (!res.ok) return setError(res.error);
      router.push('/claims?logged=1');
    });
  }

  const busy = !!uploading || !!clipBusy;

  return (
    <div className="flex flex-col gap-5">
      {typing ? (
        <div className="flex flex-col gap-2">
          <Field
            label="Product or colour SKU"
            htmlFor="claim-sku"
            hint={initialSku ? `${initialSku} was not found. Check the code, scan again or find the product by name.` : 'The code on the sticker or the box.'}
          >
            <div className="flex gap-2">
              <Input id="claim-sku" value={sku} onChange={(e) => setSku(e.target.value)} className="uppercase" placeholder="WL-DC-101-WAL" autoCapitalize="characters" />
              {canSearch ? (
                <Link href={SCAN_FOR_CLAIM} className={buttonVariants({ variant: 'outline', size: 'icon' })} aria-label="Scan the sticker">
                  <ScanLine />
                </Link>
              ) : null}
            </div>
          </Field>
          {canSearch ? (
            <button type="button" className="self-start text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => setTyping(false)}>
              Find it by name instead
            </button>
          ) : null}
        </div>
      ) : picked ? (
        <PickedProduct product={picked} onColour={(c) => setPicked({ ...picked, colourSku: c })} onChange={() => setPicked(null)} />
      ) : (
        <ProductFinder onPick={setPicked} onTypeSku={() => setTyping(true)} />
      )}

      <fieldset>
        <legend className="mb-2 text-sm font-medium">What happened?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {CLAIM_TYPES.map((t) => (
            <label
              key={t}
              className={cn(
                'flex cursor-pointer flex-col rounded-lg border border-line bg-surface p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary',
                claimType === t && 'border-primary ring-2 ring-primary',
              )}
            >
              <input type="radio" name="claim_type" value={t} checked={claimType === t} onChange={() => setClaimType(t)} className="sr-only" />
              <span className="font-semibold">{CLAIM_TYPE_LABEL[t].label}</span>
              <span className="text-xs text-muted">{CLAIM_TYPE_LABEL[t].hint}</span>
            </label>
          ))}
        </div>
      </fieldset>

      <div>
        <p className="mb-2 text-sm font-medium">
          Photos <span className="font-normal text-muted">({photos.length} of {MAX_CLAIM_PHOTOS}, at least 1)</span>
        </p>
        <div className="flex flex-wrap gap-2">
          {photos.map((p, i) => (
            <figure key={p.path} className="relative size-24 overflow-hidden rounded-md border border-line bg-white">
              <img src={p.preview} alt={`Damage photo ${i + 1}`} className="size-full object-cover" />
              <button
                type="button"
                aria-label={`Remove photo ${i + 1}`}
                onClick={() => removePhoto(p.path)}
                className="absolute top-1 right-1 rounded bg-ink/70 p-1 text-white"
              >
                <Trash2 className="size-3.5" />
              </button>
              <figcaption className="absolute inset-x-0 bottom-0 bg-ink/60 text-center text-[10px] text-white">{p.kb} KB</figcaption>
            </figure>
          ))}
          {photos.length < MAX_CLAIM_PHOTOS ? (
            <Button variant="outline" className="size-24 flex-col rounded-md text-xs" disabled={!!uploading} onClick={() => fileRef.current?.click()}>
              {uploading ? <Loader2 className="animate-spin" /> : <Camera />}
              Add photo
            </Button>
          ) : null}
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            hidden
            onChange={(e) => e.target.files?.length && addPhotos(e.target.files)}
          />
        </div>
        {uploading ? <p className="mt-1 text-xs text-muted">{uploading}</p> : null}
      </div>

      <div>
        <p className="mb-2 text-sm font-medium">
          Short video <span className="font-normal text-muted">(optional)</span>
        </p>
        {clip ? (
          <figure className="flex flex-col gap-2">
            <video src={clip.preview} controls playsInline preload="metadata" aria-label="Claim video preview" className="max-h-72 w-full rounded-lg border border-line bg-paper" />
            <figcaption className="flex items-center justify-between gap-2 text-xs text-muted">
              <span>{mb(clip.bytes)}</span>
              <Button variant="ghost" size="sm" onClick={removeClip}>
                <Trash2 /> Remove video
              </Button>
            </figcaption>
          </figure>
        ) : (
          <div className="flex flex-col items-start gap-1.5">
            <Button variant="outline" disabled={!!clipBusy} onClick={() => videoRef.current?.click()}>
              {clipBusy ? <Loader2 className="animate-spin" /> : <Video />}
              {clipBusy ?? 'Add video'}
            </Button>
            <p className="text-xs text-muted">Up to 15 MB, about 10 to 20 seconds. MP4, WebM or iPhone video.</p>
          </div>
        )}
        <input ref={videoRef} type="file" accept={CLAIM_VIDEO_ACCEPT} hidden onChange={(e) => e.target.files?.[0] && addClip(e.target.files[0])} />
      </div>

      {canLinkCustomer ? <CustomerPicker value={customer} onChange={setCustomer} /> : null}

      <Field label="Notes" htmlFor="claim-notes" hint="Which part, box number, vehicle or customer: anything that helps the review.">
        <Textarea id="claim-notes" value={notes} maxLength={1000} rows={3} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <Button size="lg" onClick={submit} disabled={saving || busy}>
        {saving ? <Loader2 className="animate-spin" /> : null} Submit claim
      </Button>
    </div>
  );
}

/** Type a product name (live search, typo tolerant), pick it; the sticker scan sits right next to it. */
function ProductFinder({ onPick, onTypeSku }: { onPick: (p: ClaimProduct) => void; onTypeSku: () => void }) {
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [searched, setSearched] = useState('');
  const term = q.trim();
  const active = term.length >= 2;

  useEffect(() => {
    if (!active) return;
    const ctrl = new AbortController();
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/search?q=${encodeURIComponent(term)}&colours=1`, { signal: ctrl.signal });
        if (res.ok) {
          setHits(((await res.json()) as { hits: SearchHit[] }).hits);
          setSearched(term);
        }
      } catch {
        /* aborted or offline: keep previous results */
      } finally {
        if (!ctrl.signal.aborted) setLoading(false);
      }
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term, active]);

  function pick(h: SearchHit) {
    const colours = h.colours ?? [];
    onPick({
      id: h.id,
      name: h.name,
      sku_code: h.sku_code,
      brand: h.brand,
      thumbUrl: h.thumbUrl,
      colours,
      // A search on a colour SKU or colour name already says which colour; a single colour needs no tap.
      colourSku: h.matchedVariant ?? (colours.length === 1 ? colours[0].variant_sku : null),
    });
  }

  const shown = active ? hits : [];
  const noMatch = active && !loading && searched === term && hits.length === 0;

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor="claim-find" className="text-sm font-medium text-ink">
        Product
      </label>
      <div className="flex gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            id="claim-find"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Type the name, like Sutton"
            autoComplete="off"
            enterKeyHint="search"
            className="pr-9 pl-9"
            aria-describedby="claim-find-status"
          />
          {loading ? <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted" aria-hidden /> : null}
        </div>
        <Link href={SCAN_FOR_CLAIM} className={buttonVariants({ variant: 'outline' })} aria-label="Scan the sticker instead">
          <ScanLine /> <span className="hidden min-[400px]:inline">Scan</span>
        </Link>
      </div>
      <p id="claim-find-status" className="sr-only" aria-live="polite">
        {active && !loading ? `${hits.length} ${hits.length === 1 ? 'product' : 'products'} found` : ''}
      </p>

      {shown.length ? (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-white">
          {shown.map((h) => (
            <li key={h.id}>
              <button type="button" onClick={() => pick(h)} className="flex w-full items-center gap-3 px-3 py-2.5 text-left hover:bg-paper focus-visible:bg-paper focus-visible:outline-none">
                <Thumb url={h.thumbUrl} className="size-12" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{h.name}</span>
                  <span className="block truncate text-xs text-muted">
                    <span className="tabular-nums tracking-[0.03em]">{h.sku_code}</span> · {formatBrandLabel(h.brand)}
                    {h.colours?.length ? ` · ${h.colours.length} ${h.colours.length === 1 ? 'colour' : 'colours'}` : ''}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      {noMatch ? <p className="text-sm text-muted">Nothing matches “{term}”. Try another word, scan the sticker, or type the SKU.</p> : null}

      <button type="button" className="self-start text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={onTypeSku}>
        Type the SKU instead
      </button>
    </div>
  );
}

/** The chosen product with its colour swatches. Tapping a swatch fills in the colour SKU the claim is saved with. */
function PickedProduct({ product, onColour, onChange }: { product: ClaimProduct; onColour: (sku: string) => void; onChange: () => void }) {
  const chosen = product.colours.find((c) => c.variant_sku === product.colourSku) ?? null;
  return (
    <section aria-label="Product" className="flex flex-col gap-3 rounded-2xl border border-line bg-surface p-3">
      <div className="flex items-center gap-3">
        <Thumb url={chosen?.thumbUrl ?? product.thumbUrl} className="size-14" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-semibold">{product.name}</p>
          <p className="truncate tabular-nums tracking-[0.03em] text-sm text-muted">
            {chosen ? chosen.variant_sku : product.sku_code}
            {chosen ? <span className="font-sans"> · {chosen.color_name}</span> : null}
          </p>
        </div>
        <Button variant="ghost" size="sm" onClick={onChange}>
          Change
        </Button>
      </div>
      {product.colours.length > 1 || (product.colours.length === 1 && !chosen) ? (
        <fieldset>
          <legend className="mb-2 text-sm font-medium">{chosen ? 'Colour' : 'Tap the colour of the damaged item'}</legend>
          <div className="flex flex-wrap gap-2">
            {product.colours.map((c) => {
              const on = c.variant_sku === product.colourSku;
              return (
                <label
                  key={c.variant_sku}
                  className={cn(
                    'flex min-h-11 cursor-pointer items-center gap-2 rounded-full border bg-white py-1.5 pr-3.5 pl-1.5 text-sm font-medium has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-primary',
                    on ? 'border-primary ring-2 ring-primary' : 'border-line hover:border-line-strong',
                  )}
                >
                  <input type="radio" name="claim_colour" value={c.variant_sku} checked={on} onChange={() => onColour(c.variant_sku)} className="sr-only" />
                  <Swatch colour={c} />
                  {c.color_name}
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </section>
  );
}

function Swatch({ colour }: { colour: SearchColour }) {
  if (colour.color_hex) return <span className="size-7 shrink-0 rounded-full border border-black/15" style={{ background: colour.color_hex }} aria-hidden />;
  if (colour.thumbUrl) return <img src={colour.thumbUrl} alt="" className="size-7 shrink-0 rounded-full border border-black/15 object-cover" />;
  return <span className="size-7 shrink-0 rounded-full border border-line bg-tint" aria-hidden />;
}

function Thumb({ url, className }: { url: string | null; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-paper', className)}>
      {url ? <img src={url} alt="" loading="lazy" className="size-full object-cover object-bottom" /> : <ImageOff className="size-4 text-muted" aria-hidden />}
    </span>
  );
}

/** Optional customer link (sales and admin only). Pre-filled from the active visit; otherwise search by name, business, mobile or GSTIN. */
function CustomerPicker({ value, onChange }: { value: PickedCustomer | null; onChange: (c: PickedCustomer | null) => void }) {
  const [q, setQ] = useState('');
  const [results, setResults] = useState<{ id: string; name: string; business: string | null; mobile: string }[]>([]);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    if (q.trim().length < 2) {
      setResults([]);
      return;
    }
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch('/api/customers/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q }) });
        const body = (await res.json().catch(() => ({}))) as { results?: typeof results };
        setResults(body.results ?? []);
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [q]);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm font-medium">
        Customer <span className="font-normal text-muted">(optional)</span>
      </p>
      {value ? (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
          <span className="min-w-0 truncate font-medium">{value.name}</span>
          <Button variant="ghost" size="sm" onClick={() => onChange(null)}>
            Remove
          </Button>
        </div>
      ) : (
        <div className="relative">
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, business, mobile or GSTIN" autoComplete="off" aria-label="Find a customer" />
          {searching ? <Loader2 className="absolute top-1/2 right-3 size-4 -translate-y-1/2 animate-spin text-muted" /> : null}
          {results.length ? (
            <ul className="absolute z-10 mt-1 w-full overflow-hidden rounded-2xl border border-line bg-white shadow-lg">
              {results.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="flex w-full flex-col px-4 py-2.5 text-left hover:bg-paper"
                    onClick={() => {
                      onChange({ id: r.id, name: r.business || r.name });
                      setQ('');
                      setResults([]);
                    }}
                  >
                    <span className="font-medium">{r.business || r.name}</span>
                    <span className="text-xs text-muted">
                      {r.business ? `${r.name}, ` : ''}
                      {r.mobile}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </div>
  );
}
