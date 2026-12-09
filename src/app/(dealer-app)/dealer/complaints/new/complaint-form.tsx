'use client';

import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { ScanLine, Search, X } from 'lucide-react';
import { PhotoPicker, type PickedPhoto } from '@/components/complaints/photo-picker';
import { QrScanner } from '@/components/qr-scanner';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/form';
import { VoiceRecorder, type VoiceNote } from '@/components/voice-recorder';
import { voiceExtension } from '@/lib/audio/mime';
import { removeComplaintFiles, uploadComplaintFile } from '@/lib/complaints/upload';
import type { SearchHit } from '@/lib/catalogue-shared';
import { fetchJson } from '@/lib/net';
import { parseProductQr } from '@/lib/qr/payload';
import { submitComplaint } from '../actions';

type Picked = { id: string | null; name: string };

/** Register a complaint: optional product (search, scan or typed), words and / or a voice note, up to three photos. */
export function ComplaintForm({ initialProduct }: { initialProduct: Picked | null }) {
  const router = useRouter();
  const [product, setProduct] = useState<Picked | null>(initialProduct);
  const [finding, setFinding] = useState<'search' | 'scan' | null>(null);
  const [term, setTerm] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [description, setDescription] = useState('');
  const [voice, setVoice] = useState<VoiceNote | null>(null);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  async function search(q: string) {
    setTerm(q);
    if (q.trim().length < 2) return setHits([]);
    try {
      const res = await fetchJson(`/api/dealer/search?q=${encodeURIComponent(q.trim())}`);
      setHits(res.ok ? ((await res.json()) as { hits: SearchHit[] }).hits : []);
    } catch {
      setHits([]);
    }
  }

  // A scanned sticker in this firm's catalogue picks the product; one outside it is kept as typed text.
  async function scanned(text: string) {
    const sku = parseProductQr(text, [window.location.host]);
    setFinding(null);
    if (!sku) return setError('That is not an INDFURN sticker.');
    setError(null);
    try {
      const res = await fetchJson(`/api/dealer/search?q=${encodeURIComponent(sku)}`);
      const found = res.ok ? ((await res.json()) as { hits: SearchHit[] }).hits[0] : null;
      setProduct(found ? { id: found.id, name: found.name } : { id: null, name: sku });
    } catch {
      setProduct({ id: null, name: sku });
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!description.trim() && !voice) return setError('Describe the problem in words or record a voice note.');
    start(async () => {
      const uploaded: string[] = [];
      let voicePath: string | null = null;
      if (voice) {
        const up = await uploadComplaintFile('complaints', voice.blob, voiceExtension(voice.mime), voice.mime);
        if (!up.ok) return setError(up.error);
        uploaded.push(up.path);
        voicePath = up.path;
      }
      const photoPaths: string[] = [];
      for (const p of photos) {
        const up = await uploadComplaintFile('complaints', p.blob, 'webp', 'image/webp');
        if (!up.ok) {
          await removeComplaintFiles(uploaded);
          return setError(up.error);
        }
        uploaded.push(up.path);
        photoPaths.push(up.path);
      }
      const res = await submitComplaint({
        productId: product?.id ?? null,
        productText: product && !product.id ? product.name : null,
        description: description.trim() || null,
        voicePath,
        photos: photoPaths,
      });
      if (!res.ok) {
        await removeComplaintFiles(uploaded);
        return setError(res.error);
      }
      router.push(`/dealer/complaints/${res.data.id}`);
    });
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <section aria-labelledby="cmp-product" className="flex flex-col gap-3">
        <h2 id="cmp-product" className="text-base font-semibold">
          Which product?
        </h2>
        {product ? (
          <div className="flex items-center justify-between gap-3 rounded-card border border-line bg-surface px-4 py-3">
            <p className="min-w-0 text-sm font-semibold break-words">{product.name}</p>
            <Button type="button" variant="ghost" size="icon" aria-label="Remove product" onClick={() => setProduct(null)}>
              <X aria-hidden />
            </Button>
          </div>
        ) : finding === 'scan' ? (
          <div className="flex flex-col gap-2">
            <QrScanner onResult={(t) => void scanned(t)} />
            <Button type="button" variant="ghost" onClick={() => setFinding(null)}>
              Cancel scan
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input value={term} onChange={(e) => void search(e.target.value)} placeholder="Product name or code…" aria-label="Search for the product" name="product-search" className="pl-10" autoComplete="off" spellCheck={false} />
              </div>
              <Button type="button" variant="outline" onClick={() => setFinding('scan')}>
                <ScanLine aria-hidden /> Scan
              </Button>
            </div>
            {hits.length ? (
              <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" className="flex min-h-12 w-full flex-col items-start justify-center px-4 py-2 text-left hover:bg-tint/50" onClick={() => (setProduct({ id: h.id, name: h.name }), setHits([]), setTerm(''))}>
                      <span className="text-sm font-semibold">{h.name}</span>
                      <span className="text-xs text-muted tabular-nums">{h.sku_code}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {term.trim().length >= 2 ? (
              <Button type="button" variant="link" className="self-start" onClick={() => (setProduct({ id: null, name: term.trim() }), setHits([]), setTerm(''))}>
                Use “{term.trim()}” as typed
              </Button>
            ) : (
              <p className="text-xs text-muted">Optional. Type a name if it is not in your catalogue.</p>
            )}
          </div>
        )}
      </section>

      <section aria-labelledby="cmp-what" className="flex flex-col gap-3">
        <h2 id="cmp-what" className="text-base font-semibold">
          What is wrong?
        </h2>
        <Field label="Describe the problem" hint="Words, a voice note, or both.">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={2000} />
        </Field>
        <VoiceRecorder value={voice} onChange={setVoice} disabled={pending} />
      </section>

      <section aria-labelledby="cmp-photos" className="flex flex-col gap-3">
        <h2 id="cmp-photos" className="text-base font-semibold">
          Photos
        </h2>
        <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} />
      </section>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? 'Registering…' : 'Register complaint'}
        </Button>
      </div>
    </form>
  );
}
