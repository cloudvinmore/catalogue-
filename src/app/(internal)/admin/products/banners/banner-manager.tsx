'use client';

import { useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, ArrowRight, Crop, Film, ImagePlus, Loader2, Timer, Trash2 } from 'lucide-react';
import { FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import {
  BRAND_VIEW_LABEL,
  HERO_LIMITS,
  HERO_RECOMMENDED,
  HERO_VIDEO_BUCKET,
  HERO_VIDEO_MAX_BYTES,
  HERO_VIDEO_TYPES,
  MAX_HERO_SLIDES,
  type BrandView,
  type HeroSlideMeta,
} from '@/lib/catalogue-shared';
import { BannerPreview } from './banner-preview';
import { BannerProductLink } from './banner-product-link';
import { compressToWebp } from '@/lib/images/compress';
import { readVideo } from '@/lib/images/video-poster';
import { warmUploadTools } from '@/lib/images/warm-upload';
import { getBrowserClient } from '@/lib/supabase/client';
import { TRAY } from '@/components/ui/pill-styles';
import { ScrollRail } from '@/components/ui/scroll-rail';
import { cn } from '@/lib/utils';
import { BANNER_ASPECTS } from '@/lib/images/photo-edit';
import { removeHeroBannerSlide, reorderHeroBanners, replaceHeroBannerSlide, saveBannerDelay, saveHeroBanner, setBannerFocus, setBannerProduct } from './actions';
import { OFFLINE_ERROR } from '@/lib/net-action';

// The photo studio (zoom, pan, turn, straighten, Fill / Fit, light): loaded only when a photo is being framed.
const PhotoStudio = dynamic(() => import('@/components/products/product-photo-editor').then((m) => m.ProductPhotoEditor), { ssr: false });

const BUCKET = 'product-images';
const TABS: { view: BrandView; label: string }[] = [
  { view: 'BOTH', label: 'Home' },
  { view: 'WESTLA', label: BRAND_VIEW_LABEL.WESTLA },
  { view: 'WONDERWOOD', label: BRAND_VIEW_LABEL.WONDERWOOD },
  { view: 'GENERAL', label: BRAND_VIEW_LABEL.GENERAL },
  { view: 'PROMO', label: BRAND_VIEW_LABEL.PROMO },
];
const DELAY_PRESETS: { ms: number; label: string }[] = [
  { ms: 4500, label: '4.5 seconds' },
  { ms: 6000, label: '6 seconds (suggested)' },
  { ms: 8000, label: '8 seconds' },
  { ms: 3000, label: '3 seconds (quick)' },
];

/** `url` is the image, or the video for a video slide (`posterUrl` = its still frame). */
export type BannerSlideItem = HeroSlideMeta & { url: string; posterUrl?: string | null; productThumbUrl?: string | null };
const isVideoFile = (f: File) => (HERO_VIDEO_TYPES as readonly string[]).includes(f.type);
const POSTER_MAX_BYTES = 900 * 1024; // product-images bucket limit is 1 MB
const MAX_INPUT_BYTES = 25 * 1024 * 1024;

async function measure(file: Blob): Promise<{ w: number; h: number }> {
  const bitmap = await createImageBitmap(file);
  const size = { w: bitmap.width, h: bitmap.height };
  bitmap.close();
  return size;
}

/** Any photo or clip is welcome; only an unreadable size or an extreme shape is turned away. */
function shapeProblem(name: string, w: number, h: number): string | null {
  const { minSide, maxSide, minRatio, maxRatio } = HERO_LIMITS;
  if (w < minSide || h < minSide) return `"${name}" is too small. Use a photo at least ${minSide} px on each side.`;
  if (w > maxSide || h > maxSide) return `"${name}" is too large. Export it under ${maxSide} px.`;
  if (w / h < minRatio || w / h > maxRatio) return `"${name}" is too tall or too wide. Crop it to between 1:4 and 6:1.`;
  return null;
}

/**
 * Home banner manager: one brand at a time, up to 6 slides each. A photo opens the banner studio first (16:9 or the desktop cinema
 * frame; zoom, pan, turn, straighten, light; the export is what the studio shows), then is compressed to WebP in the browser,
 * uploaded under `banners/`, and recorded in `app_settings.hero_banners` through the actions beside this file. A saved photo slide
 * can be re-framed with Edit (a new file, same place in the order). Videos skip the studio and keep the focal pin only.
 */
export function BannerManager({
  initialSlides,
  initialDelayMs,
}: {
  initialSlides: Record<BrandView, BannerSlideItem[]>;
  initialDelayMs: number;
}) {
  const [slidesByView, setSlidesByView] = useState<Record<BrandView, BannerSlideItem[]>>(initialSlides);
  const [view, setView] = useState<BrandView>('BOTH');
  const [delayMs, setDelayMs] = useState(initialDelayMs);
  const [delayBusy, setDelayBusy] = useState(false);

  const [busy, setBusy] = useState<{ view: BrandView; label: string } | null>(null);
  const [message, setMessage] = useState<{ view: BrandView; ok: boolean; text: string } | null>(null);
  const [confirmingPath, setConfirmingPath] = useState<string | null>(null);
  const [selected, setSelected] = useState<Partial<Record<BrandView, string>>>({});
  const [dropping, setDropping] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // The studio: new photos waiting to be framed (`videos` go up untouched after it), or one saved slide being re-framed.
  const [studio, setStudio] = useState<{ files: File[]; videos: File[]; view: BrandView; replace?: string } | null>(null);
  const [speedOpen, setSpeedOpen] = useState(false);
  // The picture each slide was made from in this visit, so Edit starts from the original rather than the compressed copy.
  const originals = useRef(new Map<string, File>());

  const slides = slidesByView[view];
  const full = slides.length >= MAX_HERO_SLIDES;
  const working = busy?.view === view;
  const note = message?.view === view ? message : null;
  const selectedIndex = Math.max(0, slides.findIndex((s) => s.path === selected[view]));
  const current = slides[selectedIndex] ?? null;
  const label = TABS.find((t) => t.view === view)!.label;

  // Two-tap delete: the confirmation lapses after 4 s so a stray tap never drops a slide.
  useEffect(() => {
    if (!confirmingPath) return;
    const t = setTimeout(() => setConfirmingPath(null), 4000);
    return () => clearTimeout(t);
  }, [confirmingPath]);

  async function selectDelay(ms: number) {
    if (delayBusy || ms === delayMs) return;
    const prev = delayMs;
    setDelayMs(ms);
    setDelayBusy(true);
    const res = await saveBannerDelay(ms).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
    setDelayBusy(false);
    if (!res.ok) {
      setDelayMs(prev);
      setMessage({ view, ok: false, text: res.error });
    }
  }

  /** A pick or a drop: photos go to the studio first (videos wait and go up with them); a lone video goes straight up. */
  function pickFiles(files: File[]) {
    if (files.length === 0 || busy) return;
    setMessage(null);
    setConfirmingPath(null);
    const remaining = MAX_HERO_SLIDES - slides.length;
    if (remaining <= 0) {
      setMessage({ view, ok: false, text: `${MAX_HERO_SLIDES} slides is the limit. Delete one to add another.` });
      return;
    }
    const batch = files.slice(0, remaining);
    const photos = batch.filter((f) => f.type.startsWith('image/'));
    const videos = batch.filter((f) => !f.type.startsWith('image/'));
    if (input.current) input.current.value = '';
    warmUploadTools(); // ready by the time the studio is done
    if (photos.length) setStudio({ files: photos, videos, view });
    else void uploadFiles(videos, view);
  }

  /** Re-frame a saved photo slide: from the original picked in this visit, else the stored file. */
  async function editSlide(slide: BannerSlideItem) {
    if (busy || slide.kind === 'video') return;
    setMessage(null);
    setConfirmingPath(null);
    const kept = originals.current.get(slide.path);
    if (kept) {
      setStudio({ files: [kept], videos: [], view, replace: slide.path });
      return;
    }
    setBusy({ view, label: 'Opening photo…' });
    try {
      const res = await fetch(slide.url);
      if (!res.ok) throw new Error('fetch');
      const blob = await res.blob();
      const name = slide.path.split('/').pop() ?? 'banner.webp';
      setStudio({ files: [new File([blob], name, { type: blob.type || 'image/webp' })], videos: [], view, replace: slide.path });
    } catch {
      setMessage({ view, ok: false, text: 'Unable to edit this photo here. Upload it again to frame it.' });
    } finally {
      setBusy(null);
    }
  }

  /** The studio's finished photos: a re-framed slide replaces its old file in place; new ones are uploaded with any waiting videos. */
  function studioDone(done: File[]) {
    const job = studio;
    setStudio(null);
    if (!job) return;
    if (job.replace) {
      if (done[0]) void replaceSlide(job.view, job.replace, done[0], job.files[0]);
      return;
    }
    // Each framed file remembers the picture it came from (only when none was skipped, so the pairs are certain).
    const sources = done.length === job.files.length ? new Map(done.map((f, i) => [f, job.files[i]])) : undefined;
    void uploadFiles([...done, ...job.videos], job.view, sources);
  }

  /** Compresses, uploads and records one photo; returns its slide (the caller adds it to the list). */
  async function uploadPhoto(at: BrandView, file: File, stem: string, prefix: string): Promise<BannerSlideItem> {
    if (file.size > MAX_INPUT_BYTES) throw new Error(`"${file.name}" is over 25 MB. Export a smaller copy.`);
    const original = await measure(file).catch(() => {
      throw new Error(`"${file.name}" could not be read. Use a JPG, PNG or WebP.`);
    });
    const problem = shapeProblem(file.name, original.w, original.h);
    if (problem) throw new Error(problem);

    setBusy({ view: at, label: `${prefix}Preparing…` });
    const blob = await compressToWebp(file, { maxDimension: HERO_RECOMMENDED.w, targetMB: 0.6 });
    const size = await measure(blob);
    const path = `${stem}.webp`;

    setBusy({ view: at, label: `${prefix}Uploading…` });
    const { error } = await (await getBrowserClient())
      .storage.from(BUCKET)
      .upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
    if (error) throw new Error(navigator.onLine ? 'The photo did not upload. Try again.' : 'The connection dropped. Reconnect and try again.');
    return { path, w: size.w, h: size.h, fx: 50, fy: 50, url: URL.createObjectURL(blob) };
  }

  async function replaceSlide(at: BrandView, oldPath: string, framed: File, source: File) {
    setMessage(null);
    try {
      const slide = await uploadPhoto(at, framed, `banners/${at.toLowerCase()}-${Date.now().toString(36)}`, '');
      setBusy({ view: at, label: 'Saving…' });
      const { url, ...meta } = slide;
      const res = await replaceHeroBannerSlide(at, oldPath, meta).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
      if (!res.ok) throw new Error(res.error);
      originals.current.delete(oldPath);
      originals.current.set(slide.path, source);
      setSlidesByView((prev) => ({
        ...prev,
        [at]: prev[at].map((s) =>
          s.path === oldPath
            ? { ...meta, url, productSku: s.productSku, productLabel: s.productLabel, productThumbUrl: s.productThumbUrl, linkTarget: s.linkTarget }
            : s,
        ),
      }));
      setSelected((prev) => ({ ...prev, [at]: slide.path }));
      setMessage({ view: at, ok: true, text: 'Slide updated.' });
    } catch (e) {
      setMessage({ view: at, ok: false, text: e instanceof Error ? e.message : 'Unable to update the slide. Please try again.' });
    } finally {
      setBusy(null);
    }
  }

  async function uploadFiles(files: File[], at: BrandView, sources?: Map<File, File>) {
    if (files.length === 0) return;
    setMessage(null);
    setConfirmingPath(null);

    const uploaded: BannerSlideItem[] = [];
    const baseStamp = Date.now();
    const batch = files.slice(0, Math.max(0, MAX_HERO_SLIDES - slidesByView[at].length));

    try {
      for (let idx = 0; idx < batch.length; idx++) {
        const file = batch[idx];
        const prefix = batch.length > 1 ? `(${idx + 1}/${batch.length}) ` : '';
        const stem = `banners/${at.toLowerCase()}-${(baseStamp + idx).toString(36)}`;
        if (isVideoFile(file)) {
          uploaded.push(await uploadVideo(at, file, stem, prefix));
          continue;
        }
        if (!file.type.startsWith('image/')) throw new Error(`"${file.name}" is not a photo or an MP4 / WebM video.`);
        const slide = await uploadPhoto(at, file, stem, prefix);
        setBusy({ view: at, label: `${prefix}Saving…` });
        const { url, ...meta } = slide;
        const saved = await saveHeroBanner(at, meta as HeroSlideMeta);
        if (!saved.ok) throw new Error(saved.error);
        originals.current.set(slide.path, sources?.get(file) ?? file);
        uploaded.push({ ...meta, url });
      }
      if (uploaded.length > 0) setMessage({ view: at, ok: true, text: uploaded.length === 1 ? 'Added. Home shows it now.' : `${uploaded.length} slides added. Home shows them now.` });
    } catch (e) {
      setMessage({ view: at, ok: false, text: e instanceof Error ? e.message : 'Unable to upload. Please try again.' });
    } finally {
      if (uploaded.length > 0) {
        setSlidesByView((prev) => ({ ...prev, [at]: [...prev[at], ...uploaded] }));
        setSelected((prev) => ({ ...prev, [at]: uploaded[uploaded.length - 1].path }));
      }
      setBusy(null);
    }
  }

  /** A looping MP4 / WebM: measured and given a 0.5 s WebP poster in the browser, then video (hero-videos) + poster (product-images). */
  async function uploadVideo(at: BrandView, file: File, stem: string, prefix: string): Promise<BannerSlideItem> {
    if (file.size > HERO_VIDEO_MAX_BYTES) throw new Error(`"${file.name}" is ${(file.size / 1024 / 1024).toFixed(0)} MB. Videos can be up to 25 MB: export a shorter 1080p clip.`);
    setBusy({ view: at, label: `${prefix}Reading video…` });
    const info = await readVideo(file).catch(() => {
      throw new Error(`"${file.name}" could not be played here. Export it as an H.264 MP4 or a WebM.`);
    });
    const problem = shapeProblem(file.name, info.w, info.h);
    if (problem) throw new Error(problem);

    const poster = info.poster.size > POSTER_MAX_BYTES ? await compressToWebp(info.poster, { maxDimension: 1600, targetMB: 0.5 }) : info.poster;
    const ext = file.type === 'video/webm' ? 'webm' : 'mp4';
    const path = `${stem}.${ext}`;
    const posterPath = `${stem}.webp`;
    const { storage } = await getBrowserClient();
    const failed = () => new Error(navigator.onLine ? 'Unable to upload the video. Please try again.' : OFFLINE_ERROR);

    setBusy({ view: at, label: `${prefix}Uploading video…` });
    const up = await storage.from(HERO_VIDEO_BUCKET).upload(path, file, { contentType: file.type, cacheControl: '31536000', upsert: false });
    if (up.error) throw failed();
    const upPoster = await storage.from(BUCKET).upload(posterPath, poster, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
    if (upPoster.error) {
      await storage.from(HERO_VIDEO_BUCKET).remove([path]);
      throw failed();
    }

    setBusy({ view: at, label: `${prefix}Saving…` });
    const meta: HeroSlideMeta = { path, kind: 'video', posterPath, w: info.w, h: info.h, fx: 50, fy: 50 };
    const saved = await saveHeroBanner(at, meta);
    if (!saved.ok) throw new Error(saved.error);
    return { ...meta, url: URL.createObjectURL(file), posterUrl: URL.createObjectURL(poster) };
  }

  async function moveSlide(index: number, delta: -1 | 1) {
    const list = slides;
    const target = index + delta;
    if (target < 0 || target >= list.length || busy) return;

    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);

    setSlidesByView((prev) => ({ ...prev, [view]: reordered }));
    setMessage(null);
    setBusy({ view, label: 'Saving order…' });
    const res = await reorderHeroBanners(view, reordered.map((s) => s.path)).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
    setBusy(null);
    if (!res.ok) {
      setSlidesByView((prev) => ({ ...prev, [view]: list }));
      setMessage({ view, ok: false, text: res.error });
    }
  }

  async function removeSlide(path: string) {
    if (confirmingPath !== path) {
      setConfirmingPath(path);
      return;
    }
    setConfirmingPath(null);
    setMessage(null);
    setBusy({ view, label: 'Deleting…' });
    const res = await removeHeroBannerSlide(view, path).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
    setBusy(null);
    if (res.ok) {
      setSlidesByView((prev) => ({ ...prev, [view]: prev[view].filter((s) => s.path !== path) }));
    } else {
      setMessage({ view, ok: false, text: res.error });
    }
  }

  /** Saves a focal point: shown at once, and put back when the server refuses it. */
  async function saveFocus(path: string, fx: number, fy: number): Promise<{ ok: true } | { ok: false; error: string }> {
    const at = view;
    const before = slidesByView[at].find((s) => s.path === path);
    if (!before) return { ok: false, error: 'That slide is no longer there.' };
    const place = (x: number, y: number) => setSlidesByView((prev) => ({ ...prev, [at]: prev[at].map((s) => (s.path === path ? { ...s, fx: x, fy: y } : s)) }));
    place(fx, fy);
    const res = await setBannerFocus(at, path, fx, fy).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
    if (!res.ok) place(before.fx, before.fy);
    return res;
  }

  /** Sets a slide's tap destination: default brand catalogue, Promotions catalogue, or a specific product. */
  async function linkSlide(
    path: string,
    target: 'brand' | 'promotions' | 'product',
    sku: string | null,
    thumbUrl?: string | null,
  ): Promise<string | null> {
    const at = view;
    const res = await setBannerProduct({ view: at, path, target, sku }).catch(() => ({ ok: false as const, error: OFFLINE_ERROR }));
    if (!res.ok) return res.error;
    setSlidesByView((prev) => ({
      ...prev,
      [at]: prev[at].map((s) =>
        s.path === path
          ? {
              ...s,
              linkTarget: res.data?.linkTarget,
              productSku: res.data?.productSku,
              productLabel: res.data?.productLabel,
              productThumbUrl: target === 'product' && sku ? (thumbUrl ?? null) : null,
            }
          : s,
      ),
    }));
    return null;
  }

  const speedLabel = DELAY_PRESETS.find((p) => p.ms === delayMs)?.label ?? `${delayMs / 1000} seconds`;
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (busy || full) return;
      e.preventDefault();
      setDropping(true);
    },
    onDragLeave: () => setDropping(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDropping(false);
      if (!busy && !full) pickFiles(Array.from(e.dataTransfer.files));
    },
  };

  return (
    <div className="flex flex-col gap-5">
      <div
        role="tablist"
        aria-label="Banner for"
        onKeyDown={(e) => {
          const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (!step) return;
          e.preventDefault();
          const next = TABS[(TABS.findIndex((t) => t.view === view) + step + TABS.length) % TABS.length].view;
          setView(next);
          setConfirmingPath(null);
          requestAnimationFrame(() => document.getElementById(`banner-tab-${next}`)?.focus());
        }}
        className={cn('no-scrollbar flex max-w-full gap-0.5 self-start overflow-x-auto', TRAY)}
      >
        {TABS.map((t) => (
          <button
            key={t.view}
            type="button"
            role="tab"
            id={`banner-tab-${t.view}`}
            aria-selected={view === t.view}
            tabIndex={view === t.view ? 0 : -1}
            aria-controls="banner-panel"
            onClick={() => {
              setView(t.view);
              setConfirmingPath(null);
            }}
            translate="no"
            className={cn(
              'h-11 shrink-0 rounded-full px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
              view === t.view ? 'bg-surface text-ink shadow-sm' : 'text-ink-2 hover:text-ink',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>

      <section id="banner-panel" role="tabpanel" aria-labelledby={`banner-tab-${view}`} className="flex min-w-0 flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-5">
        {current ? (
          <BannerPreview key={current.path} slide={current} index={selectedIndex} total={slides.length} onSave={saveFocus} />
        ) : (
          <p className="rounded-panel bg-tint px-4 py-6 text-center text-sm text-ink-2">
            {view === 'BOTH'
              ? 'No slides added. The VESLA and Wonderwud banners alternate instead.'
              : view === 'PROMO'
                ? 'No slides added. The Promotions panel is shown instead.'
                : 'No slides added. The brand panel is shown instead.'}
          </p>
        )}

        {/* The chosen slide's actions, in one row: Edit (photos), move, delete. */}
        {current ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-line pt-4">
            {current.kind === 'video' ? (
              <p className="text-[13px] text-muted">A video cannot be cropped. Move the pin instead.</p>
            ) : (
              <Button variant="outline" disabled={!!busy} onClick={() => void editSlide(current)}>
                <Crop aria-hidden /> Edit photo
              </Button>
            )}
            <div className="ml-auto flex items-center gap-1">
              <button
                type="button"
                aria-label={`Show slide ${selectedIndex + 1} earlier`}
                disabled={!!busy || selectedIndex === 0}
                onClick={() => void moveSlide(selectedIndex, -1)}
                className="press-sm inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-ink-2 hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:outline-primary disabled:text-muted/60"
              >
                <ArrowLeft className="size-4" aria-hidden /> Earlier
              </button>
              <button
                type="button"
                aria-label={`Show slide ${selectedIndex + 1} later`}
                disabled={!!busy || selectedIndex === slides.length - 1}
                onClick={() => void moveSlide(selectedIndex, 1)}
                className="press-sm inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-[13px] font-semibold text-ink-2 hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:outline-primary disabled:text-muted/60"
              >
                Later <ArrowRight className="size-4" aria-hidden />
              </button>
              <button
                type="button"
                aria-label={confirmingPath === current.path ? `Confirm deleting slide ${selectedIndex + 1}` : `Delete slide ${selectedIndex + 1}`}
                disabled={!!busy}
                onClick={() => void removeSlide(current.path)}
                className={cn(
                  'press-sm inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-full px-3 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40',
                  confirmingPath === current.path ? 'bg-danger text-on-primary' : 'text-muted hover:bg-tint hover:text-danger',
                )}
              >
                <Trash2 className="size-4" aria-hidden />
                {confirmingPath === current.path ? 'Tap again to delete' : 'Delete'}
              </button>
            </div>
          </div>
        ) : null}

        {current ? (
          <BannerProductLink
            key={`link-${current.path}`}
            view={view}
            slide={current}
            disabled={!!busy}
            onLink={(target, sku, thumbUrl) => linkSlide(current.path, target, sku, thumbUrl)}
          />
        ) : null}

        {/* Filmstrip: tap a slide to frame it; the last tile adds one (tap or drop). */}
        <ScrollRail label={`${label} slides`} className="-mx-1 flex snap-x scroll-px-1 gap-3 px-1 pt-1 pb-2">
          {slides.map((slide, i) => {
            const shown = i === selectedIndex;
            return (
              <li key={slide.path} className="w-[148px] shrink-0 snap-start">
                <button
                  type="button"
                  aria-pressed={shown}
                  aria-label={`Slide ${i + 1}${slide.kind === 'video' ? ', video' : ''}`}
                  onClick={() => {
                    setSelected((prev) => ({ ...prev, [view]: slide.path }));
                    setConfirmingPath(null);
                  }}
                  className={cn(
                    'press relative block aspect-[16/10] w-full overflow-hidden rounded-card bg-tint outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary',
                    shown ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : 'ring-1 ring-line hover:ring-line-strong',
                  )}
                >
                  {slide.kind === 'video' && !slide.posterUrl ? (
                    <video src={slide.url} muted playsInline preload="metadata" aria-hidden className="size-full object-cover" style={{ objectPosition: `${slide.fx}% ${slide.fy}%` }} />
                  ) : (
                    <img src={slide.kind === 'video' ? slide.posterUrl! : slide.url} alt="" width={slide.w} height={slide.h} draggable={false} className="size-full object-cover" style={{ objectPosition: `${slide.fx}% ${slide.fy}%` }} />
                  )}
                  {slide.kind === 'video' ? (
                    <span className="glass-scrim absolute top-1.5 left-1.5 grid size-7 place-items-center rounded-full text-on-scrim">
                      <Film className="size-3.5" aria-hidden />
                    </span>
                  ) : null}
                </button>
              </li>
            );
          })}
          {full ? null : (
            // First on a phone, where the end of the strip is off the screen.
            <li className="w-[148px] shrink-0 snap-start max-sm:order-first">
              <button
                type="button"
                disabled={!!busy}
                onClick={() => input.current?.click()}
                {...dropProps}
                className={cn(
                  'press flex aspect-[16/10] w-full flex-col items-center justify-center gap-1 rounded-card border border-dashed px-2 text-center text-[13px] font-semibold text-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
                  dropping ? 'border-primary bg-tint' : 'border-line-strong bg-paper hover:bg-tint',
                )}
              >
                {working ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
                {working ? busy.label : 'Add photo or video'}
              </button>
            </li>
          )}
        </ScrollRail>
        <input
          ref={input}
          type="file"
          accept="image/*,video/mp4,video/webm"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-label={`${label} photos or videos`}
          onChange={(e) => pickFiles(Array.from(e.target.files ?? []))}
        />
        <p className="text-xs text-muted">{full ? `${MAX_HERO_SLIDES} slides is the limit. Delete one to add another.` : 'Photos open in the crop editor first. Videos: MP4 or WebM, best under 5 MB.'}</p>
        <p role={note && !note.ok ? 'alert' : 'status'} className={cn('text-xs font-medium empty:hidden', note?.ok ? 'text-ok' : 'text-danger')}>
          {note?.text}
        </p>
      </section>

      {/* Slide speed is one setting for every brand: a quiet row, the choice in a dialog. */}
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setSpeedOpen(true)}
        className="press flex min-h-14 items-center gap-3 rounded-card border border-line bg-surface px-4 py-3 text-left shadow-contact transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:outline-primary"
      >
        <Timer aria-hidden className="size-5 text-ink-2" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-medium text-ink">Slide speed</span>
          <span className="block text-[13px] text-muted">Each slide stays for {speedLabel.replace(/ \(.*/, '')}, on every banner</span>
        </span>
        <span className="text-sm font-semibold text-primary">Change</span>
      </button>
      <FloatingDialog open={speedOpen} onClose={() => setSpeedOpen(false)} title="Slide speed" size="sm" busy={delayBusy} focusSelector={null}>
        <div role="radiogroup" aria-label="Seconds per slide" className="grid gap-2">
          {DELAY_PRESETS.map((p) => {
            const active = delayMs === p.ms;
            return (
              <button
                key={p.ms}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={delayBusy}
                onClick={() => void selectDelay(p.ms)}
                className={cn(
                  'press-sm h-12 rounded-field border text-sm font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
                  active ? 'border-primary bg-primary/[0.07] text-ink ring-1 ring-primary ring-inset' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink',
                )}
              >
                {p.label}
              </button>
            );
          })}
        </div>
      </FloatingDialog>

      {studio ? (
        <PhotoStudio
          files={studio.files}
          aspects={BANNER_ASPECTS}
          title="Crop editor"
          replaceNote="Replaces this slide"
          guides
          replacing={!!studio.replace}
          onComplete={studioDone}
          onCancel={() => setStudio(null)}
        />
      ) : null}
    </div>
  );
}
