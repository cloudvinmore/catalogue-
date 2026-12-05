'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ImagePlus, Loader2, Star, Trash2, UploadCloud } from 'lucide-react';
import { SLOW_NOTE, useSlowStatus } from '@/lib/use-slow-status';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const BUCKET = 'product-images';
const MAX_PHOTOS = 10;
const CONCURRENCY = 3;

type FileProgress = {
  id: string;
  name: string;
  stage: 'queued' | 'compressing' | 'uploading' | 'done' | 'error';
  sizeKb?: number;
  error?: string;
};

/**
 * Bulk multi-angle photo uploader for one product colour.
 *   - Supports multi-file browse (`multiple`) AND desktop drag-and-drop of multiple angles at once.
 *   - Compresses to WebP and uploads to `product-images` in parallel (3 concurrent workers) with per-file progress.
 *   - Lets editors / Graphics reorder angles (1-tap arrows or drag), promote any angle via 1-tap `Set as Main Photo`, or delete in 1 tap.
 */
export function VariantImages({
  paths,
  onChange,
  signedUrls,
  skuCode,
  variantSku,
  watermarkText,
  onUploaded,
}: {
  paths: string[];
  onChange: (next: string[]) => void;
  signedUrls: Record<string, string>;
  skuCode: string;
  variantSku: string;
  watermarkText: string | null;
  onUploaded: (path: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const pathsRef = useRef(paths);
  useEffect(() => {
    pathsRef.current = paths;
  }, [paths]);

  const previewsRef = useRef<string[]>([]);
  useEffect(() => () => {
    for (const u of previewsRef.current) URL.revokeObjectURL(u);
  }, []);

  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<FileProgress[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dragTile, setDragTile] = useState<number | null>(null);
  const [dropTile, setDropTile] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ready = /^[A-Z0-9][A-Z0-9._-]+$/.test(skuCode) && /^[A-Z0-9][A-Z0-9._-]+$/.test(variantSku);
  const busy = queue.some((q) => q.stage === 'queued' || q.stage === 'compressing' || q.stage === 'uploading');
  const slow = useSlowStatus(busy);
  const remaining = Math.max(0, MAX_PHOTOS - paths.length);

  async function processFiles(fileList: FileList | File[]) {
    setError(null);
    if (!ready) return setError('Enter the product SKU and colour SKU first.');
    const images = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|heic|heif)$/i.test(f.name));
    if (!images.length) return setError('Choose image files (JPG, PNG, or WebP).');

    const cap = Math.max(0, MAX_PHOTOS - pathsRef.current.length);
    if (cap === 0) return setError(`Maximum ${MAX_PHOTOS} angle photos reached for this colour.`);

    const chosen = images.slice(0, cap);
    if (images.length > cap) {
      setError(`Only ${cap} more ${cap === 1 ? 'photo fits' : 'photos fit'} (limit ${MAX_PHOTOS} per colour). Uploading the first ${cap}.`);
    }

    const initial: FileProgress[] = chosen.map((f, idx) => ({
      id: `${idx}-${f.name}`,
      name: f.name,
      stage: 'queued',
    }));
    setQueue(initial);

    const supabase = getBrowserClient();
    const results: (string | null)[] = new Array(chosen.length).fill(null);
    const updateItem = (idx: number, patch: Partial<FileProgress>) =>
      setQueue((prev) => prev.map((item, i) => (i === idx ? { ...item, ...patch } : item)));

    let cursor = 0;
    const worker = async () => {
      while (cursor < chosen.length) {
        const idx = cursor++;
        const file = chosen[idx];
        updateItem(idx, { stage: 'compressing' });
        try {
          const blob = await compressToWebp(file, { watermark: watermarkText });
          const sizeKb = Math.max(1, Math.round(blob.size / 1024));
          const path = `products/${skuCode}/${variantSku}/${crypto.randomUUID()}.webp`;
          updateItem(idx, { stage: 'uploading', sizeKb });
          const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, blob, {
            contentType: 'image/webp',
            cacheControl: '31536000',
            upsert: false,
          });
          if (upErr) throw upErr;
          results[idx] = path;
          onUploaded(path);
          const objUrl = URL.createObjectURL(blob);
          previewsRef.current.push(objUrl);
          setPreviews((p) => ({ ...p, [path]: objUrl }));
          updateItem(idx, { stage: 'done', sizeKb });
        } catch {
          const msg = navigator.onLine
            ? 'Server rejected file (max 1 MB after compression).'
            : 'Connection dropped while uploading.';
          updateItem(idx, { stage: 'error', error: msg });
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chosen.length) }, () => worker()));

    const added = results.filter((p): p is string => Boolean(p));
    if (added.length) onChange([...pathsRef.current, ...added]);
    if (inputRef.current) inputRef.current.value = '';
    setTimeout(() => {
      setQueue((prev) => (prev.some((q) => q.stage === 'error') ? prev : []));
    }, 1500);
  }

  function moveAngle(from: number, to: number) {
    if (to < 0 || to >= paths.length || from === to) return;
    const next = [...paths];
    const [picked] = next.splice(from, 1);
    next.splice(to, 0, picked);
    onChange(next);
  }

  function makeMain(path: string) {
    onChange([path, ...paths.filter((p) => p !== path)]);
  }

  const finishedCount = queue.filter((q) => q.stage === 'done' || q.stage === 'error').length;
  const activeCount = queue.filter((q) => q.stage === 'compressing' || q.stage === 'uploading').length;
  const displayStep = Math.min(queue.length, finishedCount + (activeCount > 0 ? 1 : 0));

  return (
    <div className="flex flex-col gap-3">
      {paths.length > 0 ? (
        <div className="flex flex-wrap gap-2.5">
          {paths.map((path, idx) => {
            const src = previews[path] ?? signedUrls[path];
            const isMain = idx === 0;
            return (
              <figure
                key={path}
                draggable={paths.length > 1}
                onDragStart={() => setDragTile(idx)}
                onDragOver={(e) => {
                  if (dragTile == null || dragTile === idx) return;
                  e.preventDefault();
                  setDropTile(idx);
                }}
                onDragLeave={() => setDropTile((cur) => (cur === idx ? null : cur))}
                onDrop={(e) => {
                  if (dragTile == null) return;
                  e.preventDefault();
                  e.stopPropagation();
                  moveAngle(dragTile, idx);
                  setDragTile(null);
                  setDropTile(null);
                }}
                onDragEnd={() => {
                  setDragTile(null);
                  setDropTile(null);
                }}
                className={cn(
                  'flex w-32 flex-col gap-1.5 rounded-panel border bg-surface p-1.5 transition-colors sm:w-36',
                  isMain ? 'border-gold' : 'border-line',
                  dropTile === idx && 'ring-2 ring-primary',
                )}
              >
                <div className="relative aspect-square overflow-hidden rounded-tag bg-tint">
                  {src ? <img src={src} alt={`Angle photo ${idx + 1}`} className="size-full object-cover" /> : null}
                  <span
                    className={cn(
                      'absolute top-1 left-1 rounded-tag px-1.5 py-0.5 text-[10px] font-semibold tabular-nums',
                      isMain ? 'bg-gold-soft text-gold-ink' : 'bg-scrim/75 text-on-scrim',
                    )}
                  >
                    {isMain ? 'Main Photo' : `Angle ${idx + 1}`}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={`Move angle ${idx + 1} earlier`}
                      disabled={idx === 0}
                      onClick={() => moveAngle(idx, idx - 1)}
                      className="flex size-7 items-center justify-center rounded-tag border border-line bg-paper text-ink transition-colors hover:bg-tint disabled:opacity-30"
                    >
                      <ArrowLeft className="size-3.5" aria-hidden />
                    </button>
                    <button
                      type="button"
                      aria-label={`Move angle ${idx + 1} later`}
                      disabled={idx === paths.length - 1}
                      onClick={() => moveAngle(idx, idx + 1)}
                      className="flex size-7 items-center justify-center rounded-tag border border-line bg-paper text-ink transition-colors hover:bg-tint disabled:opacity-30"
                    >
                      <ArrowRight className="size-3.5" aria-hidden />
                    </button>
                  </div>
                  <button
                    type="button"
                    aria-label={`Remove angle ${idx + 1}`}
                    onClick={() => onChange(paths.filter((p) => p !== path))}
                    className="flex size-7 items-center justify-center rounded-tag border border-line bg-paper text-muted transition-colors hover:border-danger hover:text-danger"
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </button>
                </div>

                {!isMain ? (
                  <button
                    type="button"
                    onClick={() => makeMain(path)}
                    className="inline-flex h-8 items-center justify-center gap-1 rounded-tag border border-line bg-paper px-2 text-[11px] font-semibold text-ink transition-colors hover:border-gold hover:bg-gold-soft/50"
                  >
                    <Star className="size-3 text-gold-ink" aria-hidden />
                    <span>Set as Main Photo</span>
                  </button>
                ) : (
                  <p className="flex h-8 items-center justify-center gap-1 rounded-tag bg-gold-soft/60 px-2 text-[11px] font-semibold text-gold-ink">
                    <Star className="size-3 fill-current" aria-hidden /> Card hero photo
                  </p>
                )}
              </figure>
            );
          })}
        </div>
      ) : null}

      {/* Bulk dropzone + multi-file selector */}
      <div
        onDragEnter={(e) => {
          if (!ready || busy || remaining === 0 || dragTile != null) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragOver={(e) => {
          if (!ready || busy || remaining === 0 || dragTile != null) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
          setDragOver(false);
        }}
        onDrop={(e) => {
          setDragOver(false);
          if (dragTile != null || !ready || busy || remaining === 0) return;
          e.preventDefault();
          if (e.dataTransfer.files?.length) void processFiles(e.dataTransfer.files);
        }}
        className={cn(
          'flex flex-col items-center justify-center gap-1.5 rounded-card border border-dashed px-4 py-4 text-center transition-colors',
          dragOver ? 'border-primary bg-tint' : 'border-line-strong bg-paper/70',
          (!ready || busy || remaining === 0) && 'opacity-70',
        )}
      >
        <button
          type="button"
          disabled={!ready || busy || remaining === 0}
          onClick={() => inputRef.current?.click()}
          className="press-sm inline-flex min-h-11 items-center gap-2 rounded-full border border-line-strong bg-surface px-4 text-xs font-semibold text-ink transition-colors hover:border-primary disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? <Loader2 className="size-4 animate-spin text-primary" aria-hidden /> : dragOver ? <UploadCloud className="size-4 text-primary" aria-hidden /> : <ImagePlus className="size-4 text-primary" aria-hidden />}
          <span>{busy ? `Uploading ${displayStep} of ${queue.length}…` : 'Add multiple photos'}</span>
        </button>
        <p className="text-[11px] text-muted tabular-nums">
          {!ready
            ? 'Enter the product SKU and colour SKU first.'
            : remaining === 0
              ? `All ${MAX_PHOTOS} photo slots filled. Remove one to replace.`
              : `Select or drag & drop 2–5+ angles at once · ${paths.length}/${MAX_PHOTOS} added`}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            if (e.target.files?.length) void processFiles(e.target.files);
          }}
        />
      </div>

      {queue.length > 0 ? (
        <div role="status" className="flex flex-col gap-1.5 rounded-panel border border-line bg-paper p-3 text-xs">
          <div className="flex items-center justify-between gap-2 font-semibold text-ink tabular-nums">
            <span>{busy ? `Uploading ${displayStep} of ${queue.length}…` : 'Upload progress'}</span>
            {slow ? <span className="font-normal text-muted">{SLOW_NOTE}</span> : null}
          </div>
          <ul className="flex flex-col gap-1">
            {queue.map((q) => (
              <li key={q.id} className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                <span className="min-w-0 truncate text-ink-2">{q.name}</span>
                <span
                  className={cn(
                    'inline-flex shrink-0 items-center gap-1 font-medium',
                    q.stage === 'done' && 'text-ok',
                    q.stage === 'error' && 'text-danger',
                    (q.stage === 'compressing' || q.stage === 'uploading' || q.stage === 'queued') && 'text-muted',
                  )}
                >
                  {q.stage === 'done' ? <CheckCircle2 className="size-3" aria-hidden /> : null}
                  {q.stage === 'compressing' || q.stage === 'uploading' ? <Loader2 className="size-3 animate-spin" aria-hidden /> : null}
                  {q.stage === 'queued'
                    ? 'Queued'
                    : q.stage === 'compressing'
                      ? 'Compressing WebP…'
                      : q.stage === 'uploading'
                        ? `Uploading (${q.sizeKb ?? 0} KB)…`
                        : q.stage === 'done'
                          ? `Uploaded (${q.sizeKb ?? 0} KB)`
                          : (q.error ?? 'Failed')}
                </span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {error ? <p className="text-xs text-danger">{error}</p> : null}
    </div>
  );
}
