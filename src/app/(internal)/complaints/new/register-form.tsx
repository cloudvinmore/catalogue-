'use client';

import Link from '@/components/app-link';
import { TaskBar } from '@/components/ui/task-bar';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useTransition } from 'react';
import { ImageOff, Loader2, Search, X } from 'lucide-react';
import { FieldCheck } from '@/components/ui/field-check';
import { ClosestMatchesNote } from '@/components/closest-matches-note';
import { PhotoPicker, type PickedPhoto } from '@/components/complaints/photo-picker';
import { Button, buttonVariants } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';
import { VoiceRecorder, type VoiceNote } from '@/components/voice-recorder';
import { runSafeAction } from '@/lib/net-action';
import { voiceExtension } from '@/lib/audio/mime';
import type { SearchHit } from '@/lib/catalogue-shared';
import { SubmitTicker, type Ticker } from '@/components/complaints/submit-ticker';
import { removeComplaintFiles, uploadComplaintFiles, type UploadItem } from '@/lib/complaints/upload';
import { fetchJson } from '@/lib/net';
import { registerComplaintForDealer } from '../actions';

export type FirmOption = { id: string; firm: string; code: string | null };
/** `id` is null for a typed name: a discontinued or unlisted item. */
type Picked = { id: string | null; name: string; thumbUrl: string | null };

const card = 'flex flex-col gap-3 rounded-card border border-line bg-surface p-4 shadow-contact sm:p-5';
const heading = 'text-xl font-bold tracking-[-0.02em]';

export function RegisterForm({ firms }: { firms: FirmOption[] }) {
  const router = useRouter();
  const [orgId, setOrgId] = useState(firms.length === 1 ? firms[0].id : '');
  const [product, setProduct] = useState<Picked | null>(null);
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
      const res = await fetchJson(`/api/search?q=${encodeURIComponent(q.trim())}`);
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

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!orgId) return setError('Select the dealer.');
    if (!product) return setError('Select the product or enter its name.');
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
        return registerComplaintForDealer({
          orgId,
          productId: product.id,
          productText: product.id ? '' : product.name,
          description,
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
      setSent(true);
      setTicker((t) => (t ? { ...t, done: true } : t));
      router.replace(`/complaints/${res.data.id}`);
    });
  }

  const typed = term.trim();

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-4">
      <section className={card}>
        <Field label="Dealer" hint="Who the complaint is from.">
          <Select value={orgId} onChange={(e) => setOrgId(e.target.value)} disabled={pending} name="dealer" required>
            <option value="">Select a dealer</option>
            {firms.map((f) => (
              <option key={f.id} value={f.id}>
                {f.code ? `${f.firm} (${f.code})` : f.firm}
              </option>
            ))}
          </Select>
        </Field>
      </section>

      <section aria-labelledby="reg-product" className={card}>
        <h2 id="reg-product" className={heading}>
          Product
        </h2>
        {product ? (
          <div className="fade-in flex items-center gap-3 rounded-full border border-line bg-tint py-1.5 pr-1.5 pl-1.5">
            <Thumb url={product.thumbUrl} round />
            <p className="min-w-0 flex-1">
              <span className="block truncate text-sm font-semibold">{product.name}</span>
              <span className="block text-xs text-muted">{product.id ? 'From the catalogue' : 'Typed name'}</span>
            </p>
            <Button type="button" variant="ghost" size="icon" aria-label="Remove product" onClick={() => setProduct(null)} disabled={pending}>
              <X aria-hidden />
            </Button>
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3.5 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input
                value={term}
                onChange={(e) => void search(e.target.value)}
                // Enter here picks nothing: it must not submit the whole complaint.
                onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
                placeholder="Product name…"
                aria-label="Search the catalogue or enter a product name"
                name="product-search"
                className="pl-10"
                autoComplete="off"
                spellCheck={false}
              />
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
            <p className="text-xs text-muted">If it is not listed, type the full name and choose it as typed.</p>
          </div>
        )}
      </section>

      <section aria-labelledby="reg-issue" className={card}>
        <h2 id="reg-issue" className={heading}>
          The issue
        </h2>
        <p id="reg-issue-hint" className="-mt-1 text-[13px] text-muted">
          Write it, or record a voice note. Say what is wrong, where, and how many pieces.
        </p>
        <Textarea ref={words} value={description} onChange={(e) => setDescription(e.target.value)} rows={4} maxLength={2000} aria-labelledby="reg-issue" aria-invalid={issueError ? true : undefined} aria-describedby={issueError || issueOk ? 'reg-issue-hint reg-issue-check' : 'reg-issue-hint'} placeholder="For example: the left armrest is cracked on 2 chairs." onBlur={() => setLeft(true)} name="description" autoComplete="off" disabled={pending} className="rounded-field py-3" />
        <VoiceRecorder value={voice} onChange={setVoice} disabled={pending} />
        <FieldCheck id="reg-issue-check" error={issueError} ok={issueOk} />
      </section>

      <section aria-labelledby="reg-photos" className={card}>
        <h2 id="reg-photos" className={heading}>
          Photos <span className="text-sm font-normal tracking-normal text-muted">Optional</span>
        </h2>
        <PhotoPicker value={photos} onChange={setPhotos} disabled={pending} onBusyChange={setCompressing} />
      </section>

      <TaskBar
        width="max-w-xl"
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
        <Button type="submit" size="lg" disabled={pending || compressing} className="max-sm:w-full">
          {pending || compressing ? <Loader2 className="animate-spin" aria-hidden /> : null}
          {compressing ? 'Preparing photos…' : pending ? 'Registering…' : 'Register complaint'}
        </Button>
        {/* On a phone the button takes the whole bar; the way back is the link above the title. */}
        <Link href="/complaints" className={buttonVariants({ variant: 'ghost', size: 'lg', className: 'max-sm:hidden' })}>
          Cancel
        </Link>
      </TaskBar>
    </form>
  );
}

function Thumb({ url, round = false }: { url: string | null; round?: boolean }) {
  return (
    <span className={`grid size-11 shrink-0 place-items-center overflow-hidden bg-tint text-muted ${round ? 'rounded-full' : 'rounded-tag'}`}>
      {url ? <img src={url} alt="" width={44} height={44} className="size-full object-cover object-[50%_82%]" /> : <ImageOff className="size-4" aria-hidden />}
    </span>
  );
}
