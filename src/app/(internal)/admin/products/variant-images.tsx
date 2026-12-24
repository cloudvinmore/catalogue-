'use client';

import { memo, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, ArrowRight, Crop, ImagePlus, Loader2, Star, X } from 'lucide-react';
import { showFlash } from '@/components/flash';
import { SLOW_NOTE, useSlowStatus } from '@/lib/use-slow-status';
import { compressToWebp } from '@/lib/images/compress';
import { warmUploadTools } from '@/lib/images/warm-upload';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { fetchImageBlob } from '@/lib/images/cors-fetch';
import type { CompareVariant } from '@/components/products/product-photo-editor';
import { ANGLES } from './angles';
import { OFFLINE_ERROR } from '@/lib/net-action';

// The studio loads the first time someone picks or edits a photo, not with the form.
const ProductPhotoEditor = dynamic(() => import('@/components/products/product-photo-editor').then((m) => m.ProductPhotoEditor), { ssr: false });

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
 *   - Multi-file picker AND desktop drag-and-drop of several angles at once. Every pick opens the photo studio first
 *     (frame to 1:1 / 4:5, fit or fill, rotate, straighten, adjust); "Use original" skips the editing, never the compression.
 *   - Compresses to WebP and uploads to `product-images`, 3 at a time; each shows as a thumbnail immediately.
 *   - Edit on a saved photo re-opens it in the studio and puts the new file in that same slot (the old file is deleted on save,
 *     like any removed photo). A re-edit is not stamped again: the brand stamp is already in the saved picture.
 *   - Reorder (arrows or drag), 1-tap main photo, delete. The first photo is the main one.
 *   - On the main colour, each slot carries a suggested angle and the ones not yet filled are listed below. Nothing is required.
 */
export const VariantImages = memo(function VariantImages({
  paths,
  onChange,
  signedUrls,
  skuCode,
  variantSku,
  watermarkText,
  onUploaded,
  onPreviewUrl,
  onPendingHeroUrl,
  getCompareVariants,
  isHero = false,
}: {
  paths: string[];
  onChange: (next: string[]) => void;
  signedUrls: Record<string, string>;
  skuCode: string;
  variantSku: string;
  watermarkText: string | null;
  onUploaded: (path: string) => void;
  /** Reports a session object URL for an uploaded path so sibling colours can preview it before saving. */
  onPreviewUrl?: (path: string, url: string) => void;
  /** Reports the first edited file's temporary object URL while this colour's very first upload is still in flight. */
  onPendingHeroUrl?: (url: string | null) => void;
  /** Snapshot of sibling colour variants with photos, resolved only when opening the photo studio. */
  getCompareVariants?: () => CompareVariant[];
  /** The product's main colour: suggest angles for its photos. */
  isHero?: boolean;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  // Read after the uploads finish, which can be a while: the list and the setter may both have moved on.
  const latest = useRef({ paths, onChange, onPendingHeroUrl });
  useEffect(() => {
    latest.current = { paths, onChange, onPendingHeroUrl };
  }, [paths, onChange, onPendingHeroUrl]);

  const urls = useRef(new Set<string>());
  useEffect(() => {
    const made = urls.current;
    return () => {
      latest.current.onPendingHeroUrl?.(null);
      made.forEach((u) => URL.revokeObjectURL(u));
    };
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
  // This session's own uploads, kept so Edit needs no download (the page's CSP does not allow fetching a blob: link).
  const sent = useRef(new Map<string, Blob>());
  const [queue, setQueue] = useState<Upload[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const [dragTile, setDragTile] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** The studio is open on these files; `replace` = the saved photo being re-edited. */
  const [editor, setEditor] = useState<{ files: File[]; replace?: string; compareVariants: CompareVariant[] } | null>(null);
  const [opening, setOpening] = useState<string | null>(null); // a saved photo being fetched for the studio
  const [replacing, setReplacing] = useState<string | null>(null); // a saved photo whose edited copy is uploading

  const ready = /^[A-Z0-9][A-Z0-9._-]+$/.test(skuCode) && /^[A-Z0-9][A-Z0-9._-]+$/.test(variantSku);
  const busy = queue.some((q) => q.stage === 'queued' || q.stage === 'uploading');
  const slow = useSlowStatus(busy);
  const full = paths.length >= MAX_PHOTOS;
  const canAdd = ready && !busy && !full && !replacing;

  /** Checks the pick, then hands it to the studio. Nothing is compressed or sent until the studio is done. */
  function pickFiles(fileList: FileList | File[]) {
    setError(null);
    if (!ready) return setError('Enter the product code and colour code first.');
    const images = Array.from(fileList).filter((f) => f.type.startsWith('image/') || /\.(png|jpe?g|webp|avif|heic|heif)$/i.test(f.name));
    if (!images.length) return setError('Choose image files (JPG, PNG, or WebP).');

    const cap = Math.max(0, MAX_PHOTOS - latest.current.paths.length);
    if (cap === 0) return setError(`Maximum ${MAX_PHOTOS} angle photos reached for this colour.`);

    const chosen = images.slice(0, cap);
    if (images.length > cap) {
      setError(`Only ${cap} more ${cap === 1 ? 'photo fits' : 'photos fit'} (limit ${MAX_PHOTOS} per colour). Opening the first ${cap}.`);
    }
    if (inputRef.current) inputRef.current.value = ''; // picking the same file again must still fire
    warmUploadTools(); // ready by the time the studio is done
    setEditor({ files: chosen, compareVariants: getCompareVariants?.() ?? [] });
  }

  /** A saved photo into the studio: fetch it (it is a signed link, or this session's own copy), then edit it as the only file. */
  async function editSaved(path: string, idx: number) {
    const own = sent.current.get(path);
    const src = signedUrls[path];
    if (!own && !src) return setError('This photo is still loading. Please try again shortly.');
    setError(null);
    setOpening(path);
    try {
      let blob = own;
      if (!blob) {
        blob = await fetchImageBlob(src);
      }
      if (!blob.size) throw new Error('empty');
      setEditor({ files: [new File([blob], `photo-${idx + 1}.webp`, { type: blob.type || 'image/webp' })], replace: path, compareVariants: getCompareVariants?.() ?? [] });
    } catch {
      setError(navigator.onLine ? 'Unable to edit this photo. Remove it and add it again.' : OFFLINE_ERROR);
    } finally {
      setOpening(null);
    }
  }

  function finishEditing(files: File[]) {
    const replace = editor?.replace;
    setEditor(null);
    if (files.length) void upload(files, replace);
  }

  /** The existing pipeline: compress to WebP, upload 3 at a time, then add to the strip (or swap into a re-edited photo's slot). */
  async function upload(chosen: File[], replace?: string) {
    if (replace) {
      setReplacing(replace);
      try {
        const blob = await compressToWebp(chosen[0], { watermark: null });
        const path = `products/${skuCode}/${variantSku}/${crypto.randomUUID()}.webp`;
        const { error: upErr } = await (await getBrowserClient()).storage.from(BUCKET).upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
        if (upErr) throw upErr;
        onUploaded(path);
        sent.current.set(path, blob);
        const url = objectUrl(blob);
        onPreviewUrl?.(path, url);
        setPreviews((p) => ({ ...p, [path]: url }));
        const now = latest.current.paths;
        // Same slot, same order: the main photo stays main. If it was removed while uploading, there is nothing to replace.
        if (now.includes(replace)) {
          latest.current.onChange(now.map((p) => (p === replace ? path : p)));
          showFlash('Photo updated. Tap Save to keep it.');
        }
      } catch {
        setError(navigator.onLine ? 'The edited photo was not accepted (max 1 MB after compression). The original is unchanged.' : 'Connection dropped while uploading. The original is unchanged.');
      } finally {
        setReplacing(null);
      }
      return;
    }

    queue.forEach((q) => release(q.preview)); // tiles left over from a failed batch
    const batch: Upload[] = chosen.map((f) => ({ id: crypto.randomUUID(), name: f.name, preview: objectUrl(f), stage: 'queued' }));
    setQueue(batch);
    const sharedPending = latest.current.paths.length === 0 && batch.length > 0;
    if (sharedPending) latest.current.onPendingHeroUrl?.(batch[0].preview);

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
          const { error: upErr } = await (await getBrowserClient()).storage.from(BUCKET).upload(path, blob, {
            contentType: 'image/webp',
            cacheControl: '31536000',
            upsert: false,
          });
          if (upErr) throw upErr;
          results[idx] = path;
          onUploaded(path);
          sent.current.set(path, blob);
          const url = objectUrl(blob);
          onPreviewUrl?.(path, url);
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
    // Clear the pending preview before revoking queue blob URLs; uploaded paths now live in `onPreviewUrl`.
    if (sharedPending) latest.current.onPendingHeroUrl?.(null);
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
        className={cn('no-scrollbar flex min-w-0 gap-2.5 overflow-x-auto rounded-card pt-0.5 pb-2', dragOver && 'bg-tint outline-2 outline-primary outline-dashed')}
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
          if (e.dataTransfer.files?.length) pickFiles(e.dataTransfer.files);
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
                {src ? <img src={src} alt={`Photo ${idx + 1}`} crossOrigin="anonymous" loading="lazy" decoding="async" className="size-full object-cover" /> : null}
                <button type="button" aria-label={`Edit photo ${idx + 1}`} title="Crop, rotate and adjust" disabled={opening !== null || replacing !== null} onClick={() => void editSaved(path, idx)} className="absolute top-0 left-0 flex size-11 items-center justify-center disabled:opacity-60">
                  <span className="flex size-7 items-center justify-center rounded-full bg-scrim/70 text-on-scrim">
                    {opening === path ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Crop className="size-4" aria-hidden />}
                  </span>
                </button>
                {replacing === path ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-surface/60">
                    <Loader2 className="size-6 animate-spin text-primary" aria-label={`Saving edited photo ${idx + 1}`} />
                  </span>
                ) : null}
                <button type="button" aria-label={`Remove photo ${idx + 1}`} onClick={() => onChange(paths.filter((p) => p !== path))} className="absolute top-0 right-0 flex size-11 items-center justify-center">
                  <span className="flex size-7 items-center justify-center rounded-full bg-scrim/70 text-on-scrim">
                    <X className="size-4" aria-hidden />
                  </span>
                </button>
                {main ? <figcaption className="absolute bottom-1 left-1 rounded-tag bg-gold-soft px-1.5 py-0.5 text-[11px] font-semibold text-gold-ink">Main photo</figcaption> : null}
              </div>
              {isHero && idx < ANGLES.length ? <span className="text-center text-xs text-muted">{ANGLES[idx]}</span> : null}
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
            if (e.target.files?.length) pickFiles(e.target.files);
          }}
        />
      </div>

      {isHero && paths.length < ANGLES.length ? (
        <p className="text-xs text-muted">
          {paths.length ? 'Still to shoot' : 'Suggested angles'}: {ANGLES.slice(paths.length).join(', ')}
        </p>
      ) : null}

      {busy ? (
        <p role="status" className="text-xs text-muted tabular-nums">
          Uploading {Math.min(queue.length, done + 1)} of {queue.length}… {slow ? SLOW_NOTE : ''}
        </p>
      ) : !ready ? (
        <p className="text-xs text-muted">Add the product code and colour name to upload photos.</p>
      ) : null}
      {failed || error ? <p className="text-xs text-danger">{failed ? `${failed.name}: ${failed.error}` : error}</p> : null}
      {editor ? (
        <ProductPhotoEditor
          files={editor.files}
          replacing={!!editor.replace}
          compareVariants={editor.compareVariants}
          onComplete={finishEditing}
          onCancel={() => setEditor(null)}
        />
      ) : null}
    </div>
  );
});
