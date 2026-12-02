'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Clock, ImagePlus, Loader2, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import {
  BRAND_VIEWS,
  BRAND_VIEW_LABEL,
  DEFAULT_PUBLIC_SLIDES,
  MAX_HERO_SLIDES,
  type BrandView,
} from '@/lib/catalogue-shared';
import { compressToWebp } from '@/lib/images/compress';
import { getBrowserClient } from '@/lib/supabase/client';
import { cn } from '@/lib/utils';
import { removeHeroBannerSlide, reorderHeroBanners, saveBannerDelay, saveHeroBanner } from './actions';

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

export type BannerSlideItem = { path: string; url: string };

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

    try {
      for (let idx = 0; idx < files.length; idx++) {
        const file = files[idx];
        if (!file.type.startsWith('image/')) {
          throw new Error(`"${file.name}" is not an image file.`);
        }
        const labelPrefix = files.length > 1 ? `(${idx + 1}/${files.length}) ` : '';
        setBusy({ view, label: `${labelPrefix}Compressing…` });
        const blob = await compressToWebp(file, { maxDimension: 1600, targetMB: 0.4 });
        const path = `banners/${view.toLowerCase()}-${(baseStamp + idx).toString(36)}.webp`;

        setBusy({ view, label: `${labelPrefix}Uploading ${Math.round(blob.size / 1024)} KB…` });
        const { error } = await getBrowserClient()
          .storage.from(BUCKET)
          .upload(path, blob, { contentType: 'image/webp', cacheControl: '31536000', upsert: false });
        if (error) throw error;

        const saved = await saveHeroBanner(view, path);
        if (!saved.ok) throw new Error(saved.error);

        uploaded.push({ path, url: URL.createObjectURL(blob) });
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

  return (
    <div className="flex flex-col gap-5">
      <Card>
        <CardContent className="flex flex-col justify-between gap-4 pt-5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-tint text-primary">
              <Clock className="size-4" aria-hidden />
            </span>
            <div>
              <p className="text-sm font-semibold text-ink">Auto-Slide Delay</p>
              <p className="text-xs text-muted">How long each Home hero slide displays before transitioning smoothly.</p>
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
                    'h-9 rounded-full border px-3.5 text-xs font-semibold tabular-nums transition-colors disabled:opacity-60',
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
            Upload up to {MAX_HERO_SLIDES} custom carousel slides per brand (compressed to WebP). Reorder slides left/right or remove individual banners at any time.
          </p>
        </CardHeader>
        <CardContent className="grid gap-5 lg:grid-cols-2">
          {BRAND_VIEWS.map((view) => {
            const slides = slidesByView[view];
            const working = busy?.view === view;
            const note = message?.view === view ? message : null;
            const full = slides.length >= MAX_HERO_SLIDES;

            return (
              <section key={view} aria-label={BRAND_VIEW_LABEL[view]} className="flex flex-col gap-4 rounded-2xl border border-line bg-paper p-4">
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
                      Using default curated lookbook slides from <code className="text-ink">public/</code> until you upload custom banners.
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
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    {slides.map((slide, i) => {
                      const confirming = confirmingPath === slide.path;
                      return (
                        <div key={slide.path} className="flex flex-col gap-2 rounded-xl border border-line bg-surface p-2">
                          <div className="relative aspect-[16/10] overflow-hidden rounded-lg bg-tint">
                            <img
                              src={slide.url}
                              alt={`${BRAND_VIEW_LABEL[view]} slide ${i + 1}`}
                              className="size-full object-cover"
                            />
                            <span className="absolute top-1.5 left-1.5 rounded-full bg-surface/90 px-2 py-0.5 text-[10px] font-semibold text-ink tabular-nums backdrop-blur-sm">
                              {String(i + 1).padStart(2, '0')}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-1">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                aria-label={`Move slide ${i + 1} left`}
                                disabled={!!busy || i === 0}
                                onClick={() => void moveSlide(view, i, -1)}
                                className="flex size-7 items-center justify-center rounded-full border border-line text-ink-2 transition-colors hover:bg-tint disabled:opacity-35"
                              >
                                <ArrowLeft className="size-3.5" />
                              </button>
                              <button
                                type="button"
                                aria-label={`Move slide ${i + 1} right`}
                                disabled={!!busy || i === slides.length - 1}
                                onClick={() => void moveSlide(view, i, 1)}
                                className="flex size-7 items-center justify-center rounded-full border border-line text-ink-2 transition-colors hover:bg-tint disabled:opacity-35"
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
                                'inline-flex h-7 items-center gap-1 rounded-full px-2 text-[11px] font-semibold transition-colors disabled:opacity-40',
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
                  <Button variant="outline" size="sm" disabled={!!busy || full} onClick={() => inputs.current[view]?.click()}>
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
