'use client';

import { memo, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, ImagePlus, Loader2, Star, X } from 'lucide-react';
import { SLOW_NOTE, useSlowStatus } from '@/lib/use-slow-status';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';

const BUCKET = 'product-images';
const MAX_PHOTOS = 10;
const CONCURRENCY = 3;

type Upload = {
  id: string;
  name: string;
  /** The picked file itself, shown at once while it is compressed and sent. */
  preview: string;
  stage: 'queued' | 'uploading' | 'done' | 'error';
  error?: string;
};

const tileButton = 'hit-44 flex h-9 flex-1 items-center justify-center rounded-tag text-ink hover:bg-tint disabled:opacity-30';

/**
 * Photo strip for one product colour.
 *   - Multi-file picker AND desktop drag-and-drop of several angles at once; each shows as a thumbnail immediately.
 *   - Compresses to WebP and uploads to `product-images`, 3 at a time.
 *   - Reorder (arrows or drag), 1-tap main photo, delete. The first photo is the main one.
 */
export const VariantImages = memo(function VariantImages({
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
  // Read after the uploads finish, which can be a while: the list and the setter may both have moved on.
  const latest = useRef({ paths, onChange });
  useEffect(() => {
    latest.current = { paths, onChange };
  }, [paths, onChange]);

  const urls = useRef(new Set<string>());
  useEffect(() => {
    const made = urls.current;
    return () => made.forEach((u) => URL.revokeObjectURL(u));
  }, []);
  const objectUrl = (blob: Blob) => {
    const url = URL.createObjectURL(blob);
    urls.current.add(url);
    return url;
  };
  const release = (url: string) => {
    URL.revokeObjectURL(url);
    urls.current.delete(url);
  };

  const [previews, setPreviews] = useState<Record<string, string>>({});
  const [queue, setQueue] = useState<Upload[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dragTile, setDragTile] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const ready = /^[A-Z0-9][A-Z0-9._-]+$/.test(skuCode) && /^[A-Z0-9][A-Z0-9._-]+$/.test(variantSku);
  const busy = queue.some((q) => q.stage === 'queued' || q.stage === 'uploading');
  const slow = useSlowStatus(busy);
  const full = paths.length >= MAX_PHOTOS;
  const canAdd = ready && !busy && !full;

  async function processFiles(fileList: FileList | File[]) {
    setError(null);
    if (!ready) return setError('Enter the product SKU and colour SKU first.');
    const images = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|heic|heif)$/i.test(f.name));
    if (!images.length) return setError('Choose image files (JPG, PNG, or WebP).');

    const cap = Math.max(0, MAX_PHOTOS - latest.current.paths.length);
    if (cap === 0) return setError(`Maximum ${MAX_PHOTOS} angle photos reached for this colour.`);

    const chosen = images.slice(0, cap);
    if (images.length > cap) {
      setError(`Only ${cap} more ${cap === 1 ? 'photo fits' : 'photos fit'} (limit ${MAX_PHOTOS} per colour). Uploading the first ${cap}.`);
    }

    queue.forEach((q) => release(q.preview)); // tiles left over from a failed batch
    const batch: Upload[] = chosen.map((f) => ({ id: crypto.randomUUID(), name: f.name, preview: objectUrl(f), stage: 'queued' }));
    setQueue(batch);

    const supabase = getBrowserClient();
    const results: (string | null)[] = new Array(chosen.length).fill(null);
    const update = (idx: number, patch: Partial<Upload>) => setQueue((prev) => prev.map((item) => (item.id === batch[idx].id ? { ...item, ...patch } : item)));

    let cursor = 0;
    const worker = async () => {
      while (cursor < chosen.length) {
        const idx = cursor++;
        update(idx, { stage: 'uploading' });
        try {
          const blob = await compressToWebp(chosen[idx], { watermark: watermarkText });
          const path = `products/${skuCode}/${variantSku}/${crypto.randomUUID()}.webp`;
          const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, blob, {
            contentType: 'image/webp',
            cacheControl: '31536000',
            upsert: false,
          });
          if (upErr) throw upErr;
          results[idx] = path;
          onUploaded(path);
          const url = objectUrl(blob);
          setPreviews((p) => ({ ...p, [path]: url }));
          update(idx, { stage: 'done' });
        } catch {
          update(idx, { stage: 'error', error: navigator.onLine ? 'Server rejected the file (max 1 MB after compression).' : 'Connection dropped while uploading.' });
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, chosen.length) }, () => worker()));

    const added = results.filter((p): p is string => Boolean(p));
    if (added.length) latest.current.onChange([...latest.current.paths, ...added]);
    if (inputRef.current) inputRef.current.value = '';
    // The real tiles replace the finished ones; failures stay on screen.
    batch.forEach((item, i) => results[i] && release(item.preview));
    setQueue((prev) => prev.filter((q) => q.stage === 'error'));
  }

  function move(from: number, to: number) {
    if (to < 0 || to >= paths.length || from === to) return;
    const next = [...paths];
    const [picked] = next.splice(from, 1);
    next.splice(to, 0, picked);
    onChange(next);
  }

  const done = queue.filter((q) => q.stage === 'done' || q.stage === 'error').length;
  const failed = queue.find((q) => q.stage === 'error');

  return (
    <div className="flex min-w-0 flex-col gap-2" data-uploading={busy || undefined}>
      <div
        className={cn('flex min-w-0 gap-2.5 overflow-x-auto rounded-card pt-0.5 pb-2', dragOver && 'bg-tint outline-2 outline-primary outline-dashed')}
        onDragOver={(e) => {
          if (dragTile != null || !canAdd) return;
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragOver(false);
        }}
        onDrop={(e) => {
          setDragOver(false);
          if (dragTile != null || !canAdd) return;
          e.preventDefault();
          if (e.dataTransfer.files?.length) void processFiles(e.dataTransfer.files);
        }}
      >
        {paths.map((path, idx) => {
          const src = previews[path] ?? signedUrls[path];
          const main = idx === 0;
          return (
            <figure
              key={path}
              draggable={paths.length > 1}
              onDragStart={() => setDragTile(idx)}
              onDragOver={(e) => dragTile != null && e.preventDefault()}
              onDrop={(e) => {
                if (dragTile == null) return;
                e.preventDefault();
                e.stopPropagation();
                move(dragTile, idx);
                setDragTile(null);
              }}
              onDragEnd={() => setDragTile(null)}
              className="flex w-32 shrink-0 flex-col gap-1"
            >
              <div className={cn('relative aspect-square overflow-hidden rounded-field border bg-tint', main ? 'border-2 border-gold' : 'border-line')}>
                {src ? <img src={src} alt={`Photo ${idx + 1}`} loading="lazy" decoding="async" className="size-full object-cover" /> : null}
                <button type="button" aria-label={`Remove photo ${idx + 1}`} onClick={() => onChange(paths.filter((p) => p !== path))} className="absolute top-0 right-0 flex size-11 items-center justify-center">
                  <span className="flex size-7 items-center justify-center rounded-full bg-scrim/70 text-on-scrim">
                    <X className="size-4" aria-hidden />
                  </span>
                </button>
                {main ? <figcaption className="absolute bottom-1 left-1 rounded-tag bg-gold-soft px-1.5 py-0.5 text-[11px] font-semibold text-gold-ink">Main photo</figcaption> : null}
              </div>
              <div className="flex gap-0.5">
                <button type="button" aria-label={`Move photo ${idx + 1} earlier`} disabled={main} onClick={() => move(idx, idx - 1)} className={tileButton}>
                  <ArrowLeft className="size-4" aria-hidden />
                </button>
                <button type="button" aria-label={`Set photo ${idx + 1} as main photo`} title="Set as main photo" aria-pressed={main} onClick={() => move(idx, 0)} className={tileButton}>
                  <Star className={cn('size-4 text-gold-ink', main && 'fill-current')} aria-hidden />
                </button>
                <button type="button" aria-label={`Move photo ${idx + 1} later`} disabled={idx === paths.length - 1} onClick={() => move(idx, idx + 1)} className={tileButton}>
                  <ArrowRight className="size-4" aria-hidden />
                </button>
              </div>
            </figure>
          );
        })}

        {queue.map((q) => (
          <div key={q.id} className="w-32 shrink-0">
            <div className={cn('relative aspect-square overflow-hidden rounded-field border bg-tint', q.stage === 'error' ? 'border-danger' : 'border-line')}>
              {/* A format the browser cannot draw (HEIC) just shows the empty mat until the WebP is ready. */}
              <img src={q.preview} alt="" decoding="async" className="size-full object-cover opacity-60" />
              <span className="absolute inset-0 flex items-center justify-center">
                {q.stage === 'error' ? (
                  <span className="rounded-tag bg-surface px-2 py-1 text-xs font-semibold text-danger">Failed</span>
                ) : (
                  <Loader2 className="size-6 animate-spin text-primary" aria-label={`Uploading ${q.name}`} />
                )}
              </span>
            </div>
          </div>
        ))}

        <button
          type="button"
          disabled={!canAdd}
          onClick={() => inputRef.current?.click()}
          className="flex aspect-square w-32 shrink-0 flex-col items-center justify-center gap-1.5 self-start rounded-field border border-dashed border-line-strong px-2 text-center text-[13px] font-semibold text-ink hover:border-primary hover:bg-tint disabled:cursor-not-allowed disabled:opacity-60"
        >
          <ImagePlus className="size-5 text-primary" aria-hidden />
          {full ? `All ${MAX_PHOTOS} slots filled` : 'Add photos'}
        </button>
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

      {busy ? (
        <p role="status" className="text-xs text-muted tabular-nums">
          Uploading {Math.min(queue.length, done + 1)} of {queue.length}… {slow ? SLOW_NOTE : ''}
        </p>
      ) : !ready ? (
        <p className="text-xs text-muted">Add the product SKU and colour name to upload photos.</p>
      ) : null}
      {failed || error ? <p className="text-xs text-danger">{failed ? `${failed.name}: ${failed.error}` : error}</p> : null}
    </div>
  );
});
