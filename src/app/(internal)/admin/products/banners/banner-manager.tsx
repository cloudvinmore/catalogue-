'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Film, ImagePlus, Loader2, Trash2 } from 'lucide-react';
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
import { compressToWebp } from '@/lib/images/compress';
import { readVideo } from '@/lib/images/video-poster';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { removeHeroBannerSlide, reorderHeroBanners, saveBannerDelay, saveHeroBanner, setBannerFocus } from './actions';

const BUCKET = 'product-images';
const TABS: { view: BrandView; label: string }[] = [
  { view: 'BOTH', label: 'All / Home' },
  { view: 'WESTLA', label: BRAND_VIEW_LABEL.WESTLA },
  { view: 'WONDERWOOD', label: BRAND_VIEW_LABEL.WONDERWOOD },
  { view: 'GENERAL', label: BRAND_VIEW_LABEL.GENERAL },
];
const DELAY_PRESETS: { ms: number; label: string }[] = [
  { ms: 3000, label: '3s' },
  { ms: 4500, label: '4.5s' },
  { ms: 6000, label: '6s' },
  { ms: 8000, label: '8s' },
];

/** `url` is the image, or the video for a video slide (`posterUrl` = its still frame). */
export type BannerSlideItem = HeroSlideMeta & { url: string; posterUrl?: string | null };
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
 * Home banner manager: one brand at a time, up to 6 slides each. Images are compressed to WebP in the browser, uploaded under
 * `banners/`, and recorded in `app_settings.hero_banners` through the actions beside this file.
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
    const res = await saveBannerDelay(ms).catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
    setDelayBusy(false);
    if (!res.ok) {
      setDelayMs(prev);
      setMessage({ view, ok: false, text: res.error });
    }
  }

  async function uploadFiles(files: File[]) {
    if (files.length === 0) return;
    setMessage(null);
    setConfirmingPath(null);

    const remaining = MAX_HERO_SLIDES - slides.length;
    if (remaining <= 0) {
      setMessage({ view, ok: false, text: `${MAX_HERO_SLIDES} slides is the limit. Delete one to add another.` });
      return;
    }

    const uploaded: BannerSlideItem[] = [];
    const baseStamp = Date.now();
    const batch = files.slice(0, remaining);
    const at = view;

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
        const { error } = await getBrowserClient()
          .storage.from(BUCKET)
          .upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
        if (error) throw new Error(navigator.onLine ? 'The photo did not upload. Try again.' : 'The connection dropped. Reconnect and try again.');

        setBusy({ view: at, label: `${prefix}Saving…` });
        const meta: HeroSlideMeta = { path, w: size.w, h: size.h, fx: 50, fy: 50 };
        const saved = await saveHeroBanner(at, meta);
        if (!saved.ok) throw new Error(saved.error);

        uploaded.push({ ...meta, url: URL.createObjectURL(blob) });
      }
      if (uploaded.length > 0) setMessage({ view: at, ok: true, text: uploaded.length === 1 ? 'Added. Home shows it now.' : `${uploaded.length} slides added. Home shows them now.` });
    } catch (e) {
      setMessage({ view: at, ok: false, text: e instanceof Error ? e.message : 'Upload failed. Try again.' });
    } finally {
      if (uploaded.length > 0) {
        setSlidesByView((prev) => ({ ...prev, [at]: [...prev[at], ...uploaded] }));
        setSelected((prev) => ({ ...prev, [at]: uploaded[uploaded.length - 1].path }));
      }
      setBusy(null);
      if (input.current) input.current.value = '';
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
    const storage = getBrowserClient().storage;
    const failed = () => new Error(navigator.onLine ? 'The video did not upload. Try again.' : 'The connection dropped. Reconnect and try again.');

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
    const res = await reorderHeroBanners(view, reordered.map((s) => s.path)).catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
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
    const res = await removeHeroBannerSlide(view, path).catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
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
    const res = await setBannerFocus(at, path, fx, fy).catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
    if (!res.ok) place(before.fx, before.fy);
    return res;
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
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
          className="flex max-w-full gap-0.5 overflow-x-auto rounded-full border border-line bg-surface p-0.5"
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
                view === t.view ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-tint hover:text-ink',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span id="slide-speed" className="text-[13px] font-semibold text-ink">
            Slide speed
          </span>
          <div role="radiogroup" aria-labelledby="slide-speed" className="inline-flex rounded-full border border-line bg-surface p-0.5">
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
                    'h-11 rounded-full px-3.5 text-[13px] font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60',
                    active ? 'bg-primary text-on-primary' : 'text-ink-2 hover:bg-tint hover:text-ink',
                  )}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <section id="banner-panel" role="tabpanel" aria-labelledby={`banner-tab-${view}`} className="flex min-w-0 flex-col gap-5 rounded-card border border-line bg-surface p-4 sm:p-5">
        {current ? <BannerPreview slide={current} name={view === 'BOTH' ? 'INDFURN' : label} index={selectedIndex} total={slides.length} onSave={saveFocus} /> : null}

        {slides.length > 0 ? (
          <ul aria-label={`${label} slides`} className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pt-1 pb-2">
            {slides.map((slide, i) => {
              const confirming = confirmingPath === slide.path;
              const shown = i === selectedIndex;
              return (
                <li key={slide.path} className="flex w-[168px] shrink-0 snap-start flex-col gap-1.5">
                  <button
                    type="button"
                    aria-pressed={shown}
                    aria-label={`Edit slide ${i + 1}`}
                    onClick={() => setSelected((prev) => ({ ...prev, [view]: slide.path }))}
                    className={cn(
                      'press relative aspect-[16/10] overflow-hidden rounded-card bg-tint outline-offset-2 focus-visible:outline-2 focus-visible:outline-primary',
                      shown ? 'ring-2 ring-primary ring-offset-2 ring-offset-surface' : 'ring-1 ring-line hover:ring-line-strong',
                    )}
                  >
                    {slide.kind === 'video' && !slide.posterUrl ? (
                      <video src={slide.url} muted playsInline preload="metadata" aria-hidden className="size-full object-cover" style={{ objectPosition: `${slide.fx}% ${slide.fy}%` }} />
                    ) : (
                      <img
                        src={slide.kind === 'video' ? slide.posterUrl! : slide.url}
                        alt=""
                        width={slide.w}
                        height={slide.h}
                        draggable={false}
                        className="size-full object-cover"
                        style={{ objectPosition: `${slide.fx}% ${slide.fy}%` }}
                      />
                    )}
                    {slide.kind === 'video' ? (
                      <span className="glass-scrim absolute top-1.5 left-1.5 grid size-7 place-items-center rounded-full text-on-scrim">
                        <Film className="size-3.5" aria-hidden />
                        <span className="sr-only">Video</span>
                      </span>
                    ) : null}
                  </button>
                  <div className="flex items-center justify-between">
                    <div className="flex">
                      <button
                        type="button"
                        aria-label={`Move slide ${i + 1} left`}
                        disabled={!!busy || i === 0}
                        onClick={() => void moveSlide(i, -1)}
                        className="press-sm flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-35"
                      >
                        <ArrowLeft className="size-4" aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label={`Move slide ${i + 1} right`}
                        disabled={!!busy || i === slides.length - 1}
                        onClick={() => void moveSlide(i, 1)}
                        className="press-sm flex size-11 items-center justify-center rounded-full text-ink-2 hover:bg-tint hover:text-ink focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-35"
                      >
                        <ArrowRight className="size-4" aria-hidden />
                      </button>
                    </div>
                    <button
                      type="button"
                      aria-label={confirming ? `Confirm deleting slide ${i + 1}` : `Delete slide ${i + 1}`}
                      disabled={!!busy}
                      onClick={() => void removeSlide(slide.path)}
                      className={cn(
                        'press-sm inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-40',
                        confirming ? 'bg-danger text-on-primary' : 'text-muted hover:bg-tint hover:text-danger',
                      )}
                    >
                      <Trash2 className="size-4" aria-hidden />
                      {confirming ? 'Delete' : null}
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        ) : null}

        <div>
          <input
            ref={input}
            type="file"
            accept="image/*,video/mp4,video/webm"
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-label={`${label} photos or videos`}
            onChange={(e) => void uploadFiles(Array.from(e.target.files ?? []))}
          />
          <button
            type="button"
            disabled={!!busy || full}
            onClick={() => input.current?.click()}
            onDragOver={(e) => {
              if (busy || full) return;
              e.preventDefault();
              setDropping(true);
            }}
            onDragLeave={() => setDropping(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDropping(false);
              if (!busy && !full) void uploadFiles(Array.from(e.dataTransfer.files));
            }}
            className={cn(
              'press flex min-h-[88px] w-full flex-col items-center justify-center gap-0.5 rounded-panel border border-dashed px-4 py-4 text-center transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-60',
              dropping ? 'border-primary bg-tint' : 'border-line-strong bg-paper hover:bg-tint',
            )}
          >
            <span className="inline-flex items-center gap-2 text-sm font-semibold text-ink">
              {working ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
              {working ? busy.label : full ? `${MAX_HERO_SLIDES} slides is the limit` : 'Add photo or video'}
            </span>
            {!working && !full ? <span className="text-xs text-muted">Photos of any size work.</span> : null}
          </button>
          <p className="mt-2 text-xs text-muted">Videos: a compressed MP4 of 5 MB or less saves data. A WebP photo uses about 50× less than a video.</p>
          {slides.length === 0 && !working ? (
            <p className="mt-2 text-xs text-muted">
              {view === 'BOTH' ? 'With no slides here, Home alternates the VESLA and Wonderwud banners.' : 'With no slides, Home shows a lettered panel in this brand’s colours.'}
            </p>
          ) : null}
          <p role={note && !note.ok ? 'alert' : 'status'} className={cn('text-xs font-medium', note ? 'mt-2' : '', note?.ok ? 'text-ok' : 'text-danger')}>
            {note?.text}
          </p>
        </div>
      </section>
    </div>
  );
}
