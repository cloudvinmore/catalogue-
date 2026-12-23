'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { Check, ImageOff, Loader2, ScanLine, Search, Send, X } from 'lucide-react';
import { FieldCheck } from '@/components/ui/field-check';
import { ClosestMatchesNote } from '@/components/closest-matches-note';
import { PhotoPicker, type PickedPhoto } from '@/components/complaints/photo-picker';
import { QrScanner } from '@/components/qr-scanner';
import { IconSwap } from '@/components/motion/icon-swap';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input, Textarea } from '@/components/ui/form';
import { TaskBar } from '@/components/ui/task-bar';
import { VoiceRecorder, type VoiceNote } from '@/components/voice-recorder';
import { voiceExtension } from '@/lib/audio/mime';
import { SubmitTicker, type Ticker } from '@/components/complaints/submit-ticker';
import { removeComplaintFiles, uploadComplaintFiles, type UploadItem } from '@/lib/complaints/upload';
import type { SearchHit } from '@/lib/catalogue-shared';
import { fetchJson } from '@/lib/net';
import { runSafeAction } from '@/lib/net-action';
import { parseProductQr } from '@/lib/qr/payload';
import { submitComplaint } from '../actions';

/** `id` is null for a typed name: an older or unlisted item. */
type Picked = { id: string | null; name: string; thumbUrl: string | null };

/** Register a complaint in three cards: the product (optional), the problem in words or voice, and up to three photos. */
export function ComplaintForm({ initialProduct }: { initialProduct: Picked | null }) {
  const router = useRouter();
  const [product, setProduct] = useState<Picked | null>(initialProduct);
  const [finding, setFinding] = useState<'search' | 'scan'>('search');
  const [term, setTerm] = useState('');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [closest, setClosest] = useState(false);
  const [description, setDescription] = useState('');
  const [voice, setVoice] = useState<VoiceNote | null>(null);
  // Said under the box once it has been left, so a missing description is known before Submit.
  const [left, setLeft] = useState(false);
  const issueError = left && !description.trim() && !voice ? 'Describe the problem in words or record a voice note.' : null;
  const issueOk = voice ? 'Voice note added' : left && description.trim() ? 'Description added' : null;
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [ticker, setTicker] = useState<Ticker | null>(null);
  const [compressing, setCompressing] = useState(false);
  const [sent, setSent] = useState(false);
  const [pending, start] = useTransition();
  const asked = useRef(0);
  const words = useRef<HTMLTextAreaElement>(null);

  // Leaving by reload or closing the tab loses the recording and the photos, so the browser asks first.
  const dirty = !sent && Boolean(description.trim() || voice || photos.length);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  async function search(q: string) {
    setTerm(q);
    const turn = ++asked.current; // a slower, older answer must not replace a newer one
    if (q.trim().length < 2) return setHits([]);
    try {
      const res = await fetchJson(`/api/dealer/search?q=${encodeURIComponent(q.trim())}`);
      const body = res.ok ? ((await res.json()) as { hits: SearchHit[]; closest?: boolean }) : { hits: [] };
      if (turn !== asked.current) return;
      setHits(body.hits);
      setClosest(Boolean(body.closest));
    } catch {
      if (turn === asked.current) setHits([]);
    }
  }

  function choose(next: Picked) {
    asked.current++;
    setProduct(next);
    setHits([]);
    setTerm('');
  }

  // A scanned sticker in this firm's catalogue picks the product; one outside it is kept as typed text.
  async function scanned(text: string) {
    const sku = parseProductQr(text, [window.location.host]);
    setFinding('search');
    if (!sku) return setError('Product sticker not recognised.');
    setError(null);
    try {
      const res = await fetchJson(`/api/dealer/search?q=${encodeURIComponent(sku)}`);
      const body = res.ok ? ((await res.json()) as { hits: SearchHit[]; closest?: boolean }) : null;
      // A sticker picks a product only on a real match: a close spelling may be another product.
      const found = body && !body.closest ? body.hits[0] : null;
      choose(found ? { id: found.id, name: found.name, thumbUrl: found.thumbUrl } : { id: null, name: sku, thumbUrl: null });
    } catch {
      choose({ id: null, name: sku, thumbUrl: null });
    }
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!description.trim() && !voice) {
      words.current?.focus();
      return setError('Describe the problem in words or record a voice note.');
    }
    start(async () => {
      let uploaded: string[] = [];
      const items: UploadItem[] = [];
      if (voice) items.push({ folder: 'complaints', blob: voice.blob, ext: voiceExtension(voice.mime), contentType: voice.mime });
      for (const p of photos) items.push({ folder: 'complaints', blob: p.blob, ext: 'webp', contentType: 'image/webp' });
      const steps = items.length ? [`Uploading files (0/${items.length})…`, 'Registering ticket…'] : ['Registering ticket…'];
      setTicker({ steps, index: 0 });
      const res = await runSafeAction(async () => {
        let voicePath: string | null = null;
        let photoPaths: string[] = [];
        if (items.length) {
          const up = await uploadComplaintFiles(items, (n, total) => setTicker({ steps: [`Uploading files (${n}/${total})…`, 'Registering ticket…'], index: 0 }));
          if (!up.ok) {
            uploaded = up.uploaded;
            return up;
          }
          uploaded = up.paths;
          voicePath = voice ? up.paths[0] : null;
          photoPaths = voice ? up.paths.slice(1) : up.paths;
        }
        setTicker({ steps, index: steps.length - 1 });
        return submitComplaint({
          productId: product?.id ?? null,
          productText: product && !product.id ? product.name : null,
          description: description.trim() || null,
          voicePath,
          photos: photoPaths,
        });
      });
      if (!res.ok) {
        // Not awaited: with no connection this cannot finish either, and the message should not wait for it.
        void runSafeAction(() => removeComplaintFiles(uploaded));
        setTicker(null);
        return setError(res.error);
      }
      if (!('data' in res)) return;
      setSent(true);
      setTicker((t) => (t ? { ...t, done: true } : t));
      router.push(`/dealer/complaints/${res.data.id}`);
    });
  }

  const typed = term.trim();

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <StepCard step="01" done={product !== null} id="cmp-product" title="Product" note="Optional">
        {product ? (
          <div className="fade-in flex items-center gap-3 rounded-full border border-line bg-tint py-1.5 pr-1.5 pl-1.5">
            <Thumb url={product.thumbUrl} round />
            <p className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{product.name}</span>
              <span className="block text-xs text-muted">{product.id ? 'From your catalogue' : 'Typed name'}</span>
            </p>
            <Button type="button" variant="ghost" size="icon" aria-label="Remove product" onClick={() => setProduct(null)} disabled={pending}>
              <X aria-hidden />
            </Button>
          </div>
        ) : finding === 'scan' ? (
          <div className="flex flex-col gap-2">
            <QrScanner onResult={(t) => void scanned(t)} />
            <Button type="button" variant="ghost" onClick={() => setFinding('search')}>
              Cancel scan
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="flex gap-2">
              <div className="relative min-w-0 flex-1">
                <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
                <Input
                  value={term}
                  onChange={(e) => void search(e.target.value)}
                  // Enter here picks nothing: it must not submit the whole complaint.
                  onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
                  placeholder="Product name…"
                  aria-label="Search your catalogue or enter a product name"
                  name="product-search"
                  className="pl-10"
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <Button type="button" variant="outline" onClick={() => setFinding('scan')}>
                <ScanLine aria-hidden /> Scan
              </Button>
            </div>
            {hits.length && closest ? <ClosestMatchesNote term={term.trim()} /> : null}
            {hits.length ? (
              <ul className="divide-y divide-line overflow-hidden rounded-field border border-line bg-surface">
                {hits.map((h) => (
                  <li key={h.id}>
                    <button type="button" className="flex min-h-14 w-full items-center gap-3 px-2.5 py-1.5 text-left hover:bg-tint/60 focus-visible:-outline-offset-2" onClick={() => choose({ id: h.id, name: h.name, thumbUrl: h.thumbUrl })}>
                      <Thumb url={h.thumbUrl} />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold">{h.name}</span>
                        <span className="block truncate text-xs text-muted tabular-nums">{h.sku_code}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
            {typed.length >= 2 ? (
              <Button type="button" variant="outline" className="max-w-full self-start" onClick={() => choose({ id: null, name: typed, thumbUrl: null })}>
                <span className="truncate">Use “{typed}” as typed</span>
              </Button>
            ) : null}
            <p className="text-xs text-muted">Not listed? Enter the product name.</p>
          </div>
        )}
      </StepCard>

      <StepCard step="02" done={Boolean(description.trim() || voice)} id="cmp-what" title="Describe the issue" note="Written description, voice note or both">
        <Textarea ref={words} value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={2000} aria-labelledby="cmp-what" aria-invalid={issueError ? true : undefined} aria-describedby={issueError || issueOk ? 'cmp-what-check' : undefined} onBlur={() => setLeft(true)} name="description" autoComplete="off" disabled={pending} className="rounded-field py-3" />
        <VoiceRecorder value={voice} onChange={setVoice} disabled={pending} />
        <FieldCheck id="cmp-what-check" error={issueError} ok={issueOk} />
      </StepCard>

      <StepCard step="03" done={photos.length > 0} id="cmp-photos" title="Photos" note="Optional">
        <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} onBusyChange={setCompressing} />
      </StepCard>

      <TaskBar
        width="max-w-2xl"
        status={
          error || (pending && ticker) ? (
            <>
              {error ? (
                <p role="alert" className="text-danger">
                  {error}
                </p>
              ) : null}
              {pending && ticker ? <SubmitTicker steps={ticker.steps} index={ticker.index} done={ticker.done} /> : null}
            </>
          ) : null
        }
      >
        <Button type="submit" disabled={pending || compressing}>
          {pending || compressing ? <Loader2 className="animate-spin" aria-hidden /> : <Send aria-hidden />}
          {compressing ? 'Preparing photos…' : pending ? 'Registering…' : 'Register complaint'}
        </Button>
        <Link href="/dealer/complaints" className={buttonVariants({ variant: 'ghost', className: 'mr-auto -ml-3' })}>
          Cancel
        </Link>
      </TaskBar>
    </form>
  );
}

function StepCard({ step, done, id, title, note, children }: { step: string; done: boolean; id: string; title: string; note: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={id} className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
        <span aria-hidden className={`grid h-[19px] min-w-9 place-items-center rounded-full text-[11px] leading-none font-bold tabular-nums transition-colors duration-[180ms] ${done ? 'bg-primary text-on-primary' : 'bg-tint text-ink-2'}`}>
          <IconSwap swapKey={done ? 'done' : 'step'} duration={0.18} className="h-[19px] w-9">
            {done ? <Check className="icon-strong m-auto !size-3.5" /> : <span className="m-auto">{step}</span>}
          </IconSwap>
        </span>
        {done ? <span className="sr-only">Done</span> : null}
        <h2 id={id} className="text-xl font-bold tracking-[-0.02em]">
          {title}
        </h2>
        <span className="ml-auto text-xs text-muted">{note}</span>
      </div>
      {children}
    </section>
  );
}

function Thumb({ url, round = false }: { url: string | null; round?: boolean }) {
  return (
    <span className={`grid size-11 shrink-0 place-items-center overflow-hidden bg-tint text-muted ${round ? 'rounded-full' : 'rounded-tag'}`}>
      {url ? <img src={url} alt="" width={44} height={44} className="size-full object-cover object-[50%_82%]" /> : <ImageOff className="size-4" aria-hidden />}
    </span>
  );
}
