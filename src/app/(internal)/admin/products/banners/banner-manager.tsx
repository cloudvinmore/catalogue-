'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import {
  BRAND_VIEWS,
  BRAND_VIEW_LABEL,
  DEFAULT_PUBLIC_SLIDES,
  HERO_LIMITS,
  HERO_RECOMMENDED,
  MAX_HERO_SLIDES,
  type BrandView,
  type HeroSlideMeta,
} from '@/lib/catalogue-shared';
import { BannerPreview } from './banner-preview';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { removeHeroBannerSlide, reorderHeroBanners, saveBannerDelay, saveHeroBanner, setBannerFocus } from './actions';

const BUCKET = 'product-images';
const DOT: Partial<Record<BrandView, string>> = {
  WESTLA: 'bg-brand-vesla',
  WONDERWOOD: 'bg-brand-wonderwud',
  GENERAL: 'bg-brand-general',
};
const DELAY_PRESETS: { ms: number; label: string }[] = [
  { ms: 3000, label: '3s' },
  { ms: 4500, label: '4.5s' },
  { ms: 6000, label: '6s' },
  { ms: 8000, label: '8s' },
];

export type BannerSlideItem = HeroSlideMeta & { url: string };

const MAX_INPUT_BYTES = 15 * 1024 * 1024;
const NAMED_RATIOS: [number, string][] = [[16 / 9, '16:9'], [3 / 2, '3:2'], [4 / 3, '4:3'], [21 / 9, '21:9']];
const ratioLabel = (w: number, h: number) => NAMED_RATIOS.find(([r]) => Math.abs(w / h - r) < 0.02)?.[1] ?? `${(w / h).toFixed(2)}:1`;
const isSmall = (w: number, h: number) => w < HERO_RECOMMENDED.minW || h < HERO_RECOMMENDED.minH;
const isOddShape = (w: number, h: number) => w / h < HERO_RECOMMENDED.minRatio - 0.01 || w / h > HERO_RECOMMENDED.maxRatio + 0.01;

async function measure(file: Blob): Promise<{ w: number; h: number }> {
  const bitmap = await createImageBitmap(file);
  const size = { w: bitmap.width, h: bitmap.height };
  bitmap.close();
  return size;
}

/** Soft warnings: the upload still goes ahead. */
function warningsFor(w: number, h: number): string[] {
  return [
    ...(isSmall(w, h) ? [`Small image: ${w} × ${h}. Use at least ${HERO_RECOMMENDED.minW} × ${HERO_RECOMMENDED.minH} for sharp tablets.`] : []),
    ...(isOddShape(w, h) ? ['Very wide or tall image: it will be cropped on phones.'] : []),
  ];
}

/**
 * Multi-slide Home hero banner manager (up to 6 slides per brand + global auto-advance delay).
 * Compresses images client-side to WebP, uploads under `banners/`, and records normalized paths in `app_settings.hero_banners`.
 */
export function BannerManager({
  initialSlides,
  initialDelayMs,
}: {
  initialSlides: Record<BrandView, BannerSlideItem[]>;
  initialDelayMs: number;
}) {
  const [slidesByView, setSlidesByView] = useState<Record<BrandView, BannerSlideItem[]>>(initialSlides);
  const [delayMs, setDelayMs] = useState(initialDelayMs);
  const [delayBusy, setDelayBusy] = useState(false);
  const [delayNote, setDelayNote] = useState<{ ok: boolean; text: string } | null>(null);

  const [busy, setBusy] = useState<{ view: BrandView; label: string } | null>(null);
  const [message, setMessage] = useState<{ view: BrandView; ok: boolean; text: string } | null>(null);
  const [confirmingPath, setConfirmingPath] = useState<string | null>(null);
  const [selected, setSelected] = useState<Partial<Record<BrandView, string>>>({});
  const [warnings, setWarnings] = useState<{ view: BrandView; list: string[] } | null>(null);
  const inputs = useRef<Partial<Record<BrandView, HTMLInputElement | null>>>({});

  // Two-tap removal safety: lapse confirmation after 4s so an accidental tap never drops a slide.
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
    setDelayNote(null);
    const res = await saveBannerDelay(ms);
    setDelayBusy(false);
    if (res.ok) {
      setDelayNote({ ok: true, text: `Auto-slide interval set to ${ms / 1000}s.` });
    } else {
      setDelayMs(prev);
      setDelayNote({ ok: false, text: res.error });
    }
  }

  async function uploadFiles(view: BrandView, fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setMessage(null);
    setConfirmingPath(null);

    const existing = slidesByView[view];
    const remaining = MAX_HERO_SLIDES - existing.length;
    if (remaining <= 0) {
      setMessage({ view, ok: false, text: `Maximum ${MAX_HERO_SLIDES} slides reached. Remove one to upload another.` });
      return;
    }

    const files = Array.from(fileList).slice(0, remaining);
    const uploaded: BannerSlideItem[] = [];
    const baseStamp = Date.now();
    const noted: string[] = [];
    setWarnings(null);

    try {
      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        if (!file.type.startsWith('image/')) {
          throw new Error(`"${file.name}" is not an image file.`);
        }
        if (file.size > MAX_INPUT_BYTES) throw new Error(`"${file.name}" is over 15 MB. Export a smaller copy.`);
        const original = await measure(file).catch(() => {
          throw new Error(`"${file.name}" could not be read. Use a JPG, PNG or WebP.`);
        });
        const ratio = original.w / original.h;
        if (original.w < HERO_LIMITS.minSide || original.h < HERO_LIMITS.minSide || ratio < HERO_LIMITS.minRatio || ratio > HERO_LIMITS.maxRatio) {
          throw new Error(`"${file.name}" is ${original.w} × ${original.h}. Use a landscape image between 1:1 and 3:1.`);
        }
        noted.push(...warningsFor(original.w, original.h));
        setWarnings({ view, list: [...new Set(noted)] });
        const labelPrefix = files.length > 1 ? `(${idx + 1}/${files.length}) ` : '';
        setBusy({ view, label: `${labelPrefix}Compressing…` });
        const blob = await compressToWebp(file, { maxDimension: HERO_RECOMMENDED.w, targetMB: 0.6 });
        const size = await measure(blob);
        const path = `banners/${view.toLowerCase()}-${(baseStamp + idx).toString(36)}.webp`;

        setBusy({ view, label: `${labelPrefix}Uploading ${Math.round(blob.size / 1024)} KB…` });
        const { error } = await getBrowserClient()
          .storage.from(BUCKET)
          .upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
        if (error) throw error;

        const meta: HeroSlideMeta = { path, w: size.w, h: size.h, fx: 50, fy: 50 };
        const saved = await saveHeroBanner(view, meta);
        if (!saved.ok) throw new Error(saved.error);

        uploaded.push({ ...meta, url: URL.createObjectURL(blob) });
      }

      if (uploaded.length > 0) {
        setSlidesByView((prev) => ({ ...prev, [view]: [...prev[view], ...uploaded] }));
        setMessage({
          view,
          ok: true,
          text: uploaded.length === 1 ? 'Slide uploaded and added.' : `${uploaded.length} slides uploaded and added.`,
        });
      }
    } catch (e) {
      if (uploaded.length > 0) {
        setSlidesByView((prev) => ({ ...prev, [view]: [...prev[view], ...uploaded] }));
      }
      setMessage({ view, ok: false, text: e instanceof Error ? e.message : 'Upload failed. Try again.' });
    } finally {
      setBusy(null);
      const input = inputs.current[view];
      if (input) input.value = '';
    }
  }

  async function moveSlide(view: BrandView, index: number, delta: -1 | 1) {
    const list = slidesByView[view];
    const target = index + delta;
    if (target < 0 || target >= list.length || busy) return;

    const reordered = [...list];
    const [moved] = reordered.splice(index, 1);
    reordered.splice(target, 0, moved);

    setSlidesByView((prev) => ({ ...prev, [view]: reordered }));
    setMessage(null);
    setBusy({ view, label: 'Saving order…' });
    const res = await reorderHeroBanners(
      view,
      reordered.map((s) => s.path),
    );
    setBusy(null);
    if (res.ok) {
      setMessage({ view, ok: true, text: 'Slide order updated.' });
    } else {
      setSlidesByView((prev) => ({ ...prev, [view]: list }));
      setMessage({ view, ok: false, text: res.error });
    }
  }

  async function removeSlide(view: BrandView, path: string) {
    if (confirmingPath !== path) {
      setConfirmingPath(path);
      return;
    }
    setConfirmingPath(null);
    setMessage(null);
    setBusy({ view, label: 'Removing…' });
    const res = await removeHeroBannerSlide(view, path);
    setBusy(null);
    if (res.ok) {
      setSlidesByView((prev) => ({ ...prev, [view]: prev[view].filter((s) => s.path !== path) }));
      setMessage({ view, ok: true, text: 'Slide removed.' });
    } else {
      setMessage({ view, ok: false, text: res.error });
    }
  }

  async function moveFocus(view: BrandView, path: string, fx: number, fy: number) {
    const before = slidesByView[view].find((s) => s.path === path);
    if (!before) return;
    const place = (x: number, y: number) => setSlidesByView((prev) => ({ ...prev, [view]: prev[view].map((s) => (s.path === path ? { ...s, fx: x, fy: y } : s)) }));
    place(fx, fy); // optimistic
    setMessage(null);
    const res = await setBannerFocus(view, path, fx, fy).catch(() => ({ ok: false as const, error: 'No connection. Try again.' }));
    if (!res.ok) {
      place(before.fx, before.fy);
      setMessage({ view, ok: false, text: res.error });
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby="banner-size-h" className="rounded-2xl border border-line bg-surface p-5">
        <h2 id="banner-size-h" className="text-sm font-semibold text-ink">
          Recommended size
        </h2>
        <p className="mt-1.5 max-w-[75ch] text-sm leading-relaxed text-ink-2">
          Recommended 2400 × 1350 px (16:9). Minimum 1600 × 900. Any shape from 4:3 to 21:9 works. JPG, PNG or WebP up to 15 MB; we store a sharp WebP of about 0.5 MB. Keep the product inside the middle 70% so phones do not crop it.
        </p>
      </section>

      <Card>
        <CardContent className="flex flex-col justify-between gap-4 pt-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tint text-primary">
              <Clock className="size-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold text-ink">Auto-slide delay</p>
              <p className="text-xs text-muted">How long each Home slide stays on screen.</p>
              {delayNote ? (
                <p role={delayNote.ok ? 'status' : 'alert'} className={cn('mt-1 text-xs', delayNote.ok ? 'text-ok' : 'text-danger')}>
                  {delayNote.text}
                </p>
              ) : null}
            </div>
          </div>

          <div role="radiogroup" aria-label="Auto-slide interval" className="flex shrink-0 flex-wrap items-center gap-1.5">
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
                    'h-11 rounded-full border px-4 text-xs font-semibold tabular-nums transition-colors disabled:opacity-60',
                    active ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-ink-2 hover:bg-tint hover:text-ink',
                  )}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <p className="text-sm text-muted">
            Up to {MAX_HERO_SLIDES} slides per brand. The first slide sets the shape of the frame.
          </p>
        </CardHeader>
        <CardContent className="grid gap-5 xl:grid-cols-2">
          {BRAND_VIEWS.map((view) => {
            const slides = slidesByView[view];
            const working = busy?.view === view;
            const note = message?.view === view ? message : null;
            const full = slides.length >= MAX_HERO_SLIDES;

            return (
              <section key={view} aria-label={BRAND_VIEW_LABEL[view]} className="flex min-w-0 flex-col gap-4 rounded-2xl border border-line bg-paper p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div translate="no" className="flex items-center gap-2 font-semibold text-ink">
                    {DOT[view] ? <span className={cn('size-2.5 rounded-full', DOT[view])} aria-hidden /> : null}
                    <span>{BRAND_VIEW_LABEL[view]}</span>
                  </div>
                  <span className="rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-medium text-muted tabular-nums">
                    {slides.length} / {MAX_HERO_SLIDES} slides
                  </span>
                </div>

                {slides.length === 0 ? (
                  <div className="flex flex-col gap-3 rounded-xl border border-dashed border-line-strong bg-surface/60 p-3.5">
                    <p className="text-xs leading-relaxed text-muted">
                      Showing the default photos until you upload your own.
                    </p>
                    <div className="grid grid-cols-4 gap-2">
                      {DEFAULT_PUBLIC_SLIDES.map((p, idx) => (
                        <div key={p} className="relative aspect-[4/5] overflow-hidden rounded-lg border border-line bg-tint">
                          <img src={encodeURI(p)} alt={`Default slide ${idx + 1}`} loading="lazy" className="size-full object-cover opacity-85" />
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 md:grid-cols-3">
                    {slides.map((slide, i) => {
                      const confirming = confirmingPath === slide.path;
                      const shown = (selected[view] ?? slides[0].path) === slide.path;
                      return (
                        <div key={slide.path} className={cn('flex flex-col gap-2 rounded-xl border bg-surface p-2', shown ? 'border-primary' : 'border-line')}>
                          <button
                            type="button"
                            aria-pressed={shown}
                            aria-label={`Preview slide ${i + 1}`}
                            onClick={() => setSelected((prev) => ({ ...prev, [view]: slide.path }))}
                            className="relative aspect-[16/10] overflow-hidden rounded-lg bg-tint"
                          >
                            <img
                              src={slide.url}
                              alt={`${BRAND_VIEW_LABEL[view]} slide ${i + 1}`}
                              width={slide.w}
                              height={slide.h}
                              className="size-full object-cover"
                              style={{ objectPosition: `${slide.fx}% ${slide.fy}%` }}
                            />
                          </button>
                          <p className="text-[11px] text-muted tabular-nums">
                            {slide.w} × {slide.h} · {ratioLabel(slide.w, slide.h)}
                          </p>
                          {isSmall(slide.w, slide.h) ? (
                            <p className="self-start rounded-full bg-gold-soft px-2.5 py-0.5 text-[11px] font-semibold text-gold-ink">Below 1600 × 900</p>
                          ) : null}
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Move slide ${i + 1} left`}
                                disabled={!!busy || i === 0}
                                onClick={() => void moveSlide(view, i, -1)}
                                className="press flex size-11 items-center justify-center rounded-full border border-line text-ink-2 hover:bg-tint disabled:opacity-35"
                              >
                                <ArrowLeft className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move slide ${i + 1} right`}
                                disabled={!!busy || i === slides.length - 1}
                                onClick={() => void moveSlide(view, i, 1)}
                                className="press flex size-11 items-center justify-center rounded-full border border-line text-ink-2 hover:bg-tint disabled:opacity-35"
                              >
                                <ArrowRight className="size-3.5" />
                              </button>
                            </div>
                            <button
                              type="button"
                              aria-label={confirming ? `Confirm removing slide ${i + 1}` : `Remove slide ${i + 1}`}
                              disabled={!!busy}
                              onClick={() => void removeSlide(view, slide.path)}
                              className={cn(
                                'inline-flex h-11 min-w-11 items-center justify-center gap-1 rounded-full px-2 text-[11px] font-semibold transition-colors disabled:opacity-40',
                                confirming ? 'bg-danger text-on-primary' : 'text-muted hover:bg-tint hover:text-danger',
                              )}
                            >
                              <Trash2 className="size-3.5" />
                              {confirming ? 'Tap' : null}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {slides.length ? (
                  <BannerPreview
                    first={slides[0]}
                    slide={slides.find((s) => s.path === selected[view]) ?? slides[0]}
                    label={BRAND_VIEW_LABEL[view]}
                    onFocus={(path, fx, fy) => void moveFocus(view, path, fx, fy)}
                  />
                ) : null}

                {warnings?.view === view && warnings.list.length ? (
                  <ul role="status" className="flex flex-col gap-1 text-xs font-medium text-gold-ink">
                    {warnings.list.map((w) => (
                      <li key={w}>{w}</li>
                    ))}
                  </ul>
                ) : null}

                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <input
                    ref={(el) => {
                      inputs.current[view] = el;
                    }}
                    type="file"
                    accept="image/*"
                    multiple
                    className="sr-only"
                    tabIndex={-1}
                    aria-label={`${BRAND_VIEW_LABEL[view]} banner files`}
                    onChange={(e) => void uploadFiles(view, e.target.files)}
                  />
                  <Button variant="outline" disabled={!!busy || full} onClick={() => inputs.current[view]?.click()}>
                    {working ? <Loader2 className="animate-spin" /> : <ImagePlus />}
                    {working ? busy.label : full ? `Max ${MAX_HERO_SLIDES} slides reached` : slides.length > 0 ? 'Add slide' : 'Upload slides'}
                  </Button>
                </div>

                {note ? (
                  <p role={note.ok ? 'status' : 'alert'} className={cn('text-xs font-medium', note.ok ? 'text-ok' : 'text-danger')}>
                    {note.text}
                  </p>
                ) : null}
              </section>
            );
          })}
        </CardContent>
      </Card>
    </div>
  );
}
