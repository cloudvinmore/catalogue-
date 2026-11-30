'use client';

import { useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Camera, Loader2, ScanLine, Trash2 } from 'lucide-react';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { CLAIM_BUCKET, CLAIM_TYPES, CLAIM_TYPE_LABEL, MAX_CLAIM_PHOTOS, newClaimSchema, type ClaimType } from '@/lib/validation/claim';
import { Button, buttonVariants } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';
import { cn } from '@/lib/utils';
import { createClaim, discardClaimPhotos } from '../actions';

export type ClaimProduct = { sku: string; name: string; productSku: string; colorName: string | null; colorHex: string | null };

type Photo = { path: string; preview: string; kb: number };

type PickedCustomer = { id: string; name: string };

export function ClaimForm({
  userId,
  initialSku,
  product,
  canLinkCustomer = false,
  defaultCustomer = null,
}: {
  userId: string;
  initialSku: string;
  product: ClaimProduct | null;
  canLinkCustomer?: boolean;
  defaultCustomer?: PickedCustomer | null;
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [sku, setSku] = useState(product?.sku ?? initialSku);
  const [claimType, setClaimType] = useState<ClaimType | null>(null);
  const [notes, setNotes] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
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

  function submit() {
    setError(null);
    const parsed = newClaimSchema.safeParse({ sku, claim_type: claimType ?? undefined, notes, photos: photos.map((p) => p.path), customer_id: canLinkCustomer ? customer?.id : undefined });
    if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the form.');
    startSave(async () => {
      const res = await createClaim(parsed.data);
      if (!res.ok) return setError(res.error);
      router.push('/claims?logged=1');
    });
  }

  return (
    <div className="flex flex-col gap-5">
      {product ? (
        <div className="flex items-center gap-3 rounded-lg border border-line bg-surface p-3">
          {product.colorHex ? <span className="size-8 shrink-0 rounded-full border border-black/15" style={{ background: product.colorHex }} /> : null}
          <div className="min-w-0 flex-1">
            <p className="truncate font-semibold">{product.name}</p>
            <p className="font-mono text-sm text-muted">
              {product.sku}
              {product.colorName ? ` · ${product.colorName}` : ''}
            </p>
          </div>
          <Link href="/scan" className={buttonVariants({ variant: 'ghost', size: 'sm' })}>
            Change
          </Link>
        </div>
      ) : (
        <Field label="Product or colour SKU" htmlFor="claim-sku" hint={initialSku ? `${initialSku} was not found. Check the code or scan again.` : 'Scan the sticker or type the code.'}>
          <div className="flex gap-2">
            <Input id="claim-sku" value={sku} onChange={(e) => setSku(e.target.value)} className="uppercase" placeholder="WL-DC-101-WAL" />
            <Link href="/scan" className={buttonVariants({ variant: 'outline' })} aria-label="Scan sticker">
              <ScanLine />
            </Link>
          </div>
        </Field>
      )}

      <fieldset>
        <legend className="mb-2 text-sm font-medium">What happened?</legend>
        <div className="grid gap-2 sm:grid-cols-2">
          {CLAIM_TYPES.map((t) => (
            <label
              key={t}
              className={cn(
                'flex cursor-pointer flex-col rounded-lg border border-line bg-surface p-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent-strong',
                claimType === t && 'border-ink ring-2 ring-ink',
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
            <Button variant="outline" className="size-24 flex-col text-xs" disabled={!!uploading} onClick={() => fileRef.current?.click()}>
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

      {canLinkCustomer ? <CustomerPicker value={customer} onChange={setCustomer} /> : null}

      <Field label="Notes" htmlFor="claim-notes" hint="Which part, box number, vehicle or customer — anything that helps the review.">
        <Textarea id="claim-notes" value={notes} maxLength={1000} rows={3} onChange={(e) => setNotes(e.target.value)} />
      </Field>

      {error ? <Alert tone="error">{error}</Alert> : null}

      <Button size="lg" onClick={submit} disabled={saving || !!uploading}>
        {saving ? <Loader2 className="animate-spin" /> : null} Submit claim
      </Button>
    </div>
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
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, business, mobile or GSTIN" autoComplete="off" />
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
