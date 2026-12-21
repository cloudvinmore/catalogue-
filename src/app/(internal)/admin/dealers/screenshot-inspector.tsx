'use client';

import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImageUp, Loader2, ScanSearch } from 'lucide-react';
import { Pills } from '@/components/filter-pills';
import { DialogActions, useFooterSlot } from '@/components/floating-dialog';
import { Sheet } from '@/components/sheet';
import { Button } from '@/components/ui/button';
import { Alert } from '@/components/ui/card';

/**
 * Brings out the faint watermark of a leaked screenshot (a dealer's or a staff member's). Everything happens on a canvas in this browser: the file is
 * never sent or stored, and it is dropped when the sheet closes. Keep it that way (no fetch, no upload, no storage).
 */
export function ScreenshotInspector({ open: controlled, onClose }: { /** Opened from elsewhere (the Security tools menu): no button of its own. */ open?: boolean; onClose?: () => void } = {}) {
  const [own, setOwn] = useState(false);
  const open = controlled ?? own;
  const close = () => (onClose ? onClose() : setOwn(false));
  const footer = useFooterSlot();
  return (
    <>
      {controlled === undefined ? (
        <Button variant="outline" onClick={() => setOwn(true)}>
          <ScanSearch aria-hidden /> Inspect screenshot
        </Button>
      ) : null}
      <Sheet open={open} onClose={close} title="Inspect screenshot" note="Runs on this device. The picture is not uploaded or saved." focusField={false} footer={footer.slot} className="max-h-[92dvh] lg:w-[min(52rem,92vw)]">
        <Inspector footerEl={footer.el} onClose={close} />
      </Sheet>
    </>
  );
}

const MODES = ['Auto reveal', 'High contrast', 'Invert', 'Original'] as const;
type Mode = (typeof MODES)[number];

/** Longest side worked on. A phone screenshot fits, and WhatsApp sends at most 1600. */
const MAX_SIDE = 2800;
/** A difference larger than this (of 255) is a photo edge, not the watermark, and is faded out in Auto reveal. */
const EDGE = 14;

/** The picture, a running-sum table of its brightness for fast local averages, and its most common light and dark tones. */
type Picture = { source: HTMLCanvasElement; width: number; height: number; sums: Uint32Array; light: number; dark: number };

async function readPicture(file: File): Promise<Picture> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const width = Math.max(1, Math.round(bitmap.width * scale));
  const height = Math.max(1, Math.round(bitmap.height * scale));
  const source = document.createElement('canvas');
  source.width = width;
  source.height = height;
  const ctx = source.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const { data } = ctx.getImageData(0, 0, width, height);

  const sums = new Uint32Array((width + 1) * (height + 1));
  const histogram = new Uint32Array(256);
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const luma = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
      histogram[luma]++;
      row += luma;
      sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1] + row;
    }
  }
  // Paper behind a page and the black round a full-screen photo are the two flat areas a mark is read from.
  const peak = (from: number, to: number) => histogram.reduce((best, n, tone) => (tone >= from && tone < to && n > histogram[best] ? tone : best), from);
  return { source, width, height, sums, light: peak(128, 256), dark: peak(0, 128) };
}

/** Average brightness of the square of this radius round every pixel. */
function average({ width, height, sums }: Picture, radius: number) {
  const out = new Float32Array(width * height);
  const stride = width + 1;
  for (let y = 0; y < height; y++) {
    const top = Math.max(0, y - radius) * stride;
    const bottom = Math.min(height, y + radius + 1) * stride;
    const tall = (bottom - top) / stride;
    for (let x = 0; x < width; x++) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width, x + radius + 1);
      out[y * width + x] = (sums[bottom + right] - sums[bottom + left] - sums[top + right] + sums[top + left]) / (tall * (right - left));
    }
  }
  return out;
}

function draw(canvas: HTMLCanvasElement, picture: Picture, mode: Mode, contrast: number, brightness: number, fine: Float32Array, wide: Float32Array) {
  const { width, height, source } = picture;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  if (mode === 'Original') return ctx.drawImage(source, 0, 0);
  const image = ctx.createImageData(width, height);
  const px = image.data;
  for (let i = 0, p = 0; i < fine.length; i++, p += 4) {
    let v: number;
    if (mode === 'Auto reveal') {
      // Each pixel against its surroundings, so the mark shows on light and dark areas alike.
      let d = fine[i] - wide[i];
      const size = Math.abs(d);
      if (size > EDGE) d *= Math.max(0, 2 - size / EDGE);
      v = 128 + d * contrast;
    } else {
      // Light areas are stretched round the commonest light tone and dark areas round the commonest dark one, so both show at once.
      v = 128 + (fine[i] - (fine[i] >= 128 ? picture.light : picture.dark) + brightness) * contrast;
      v = v < 0 ? 0 : v > 255 ? 255 : v;
      if (mode === 'Invert') v = 255 - v;
    }
    px[p] = px[p + 1] = px[p + 2] = v; // clamped by the array itself
    px[p + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
}

function Inspector({ footerEl, onClose }: { footerEl: HTMLElement | null; onClose: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const latest = useRef(0); // only the newest file chosen is shown
  const [picture, setPicture] = useState<(Picture & { name: string; fine: Float32Array; wide: Float32Array }) | null>(null);
  const [mode, setMode] = useState<Mode>('Auto reveal');
  const [contrast, setContrast] = useState(18);
  const [brightness, setBrightness] = useState(0);
  const [actualSize, setActualSize] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = async (file: File | undefined) => {
    if (!file) return;
    const turn = ++latest.current;
    setBusy(true);
    setError(null);
    try {
      const next = await readPicture(file);
      if (turn !== latest.current) return;
      setPicture({ ...next, name: file.name, fine: average(next, 1), wide: average(next, Math.max(8, Math.round(next.width / 80))) });
      setBrightness(0);
    } catch {
      if (turn === latest.current) setError('This browser could not open that file. Use a JPG, PNG or WebP picture.');
    } finally {
      if (turn === latest.current) setBusy(false);
    }
  };

  // A drop anywhere on the sheet or its backdrop counts, and never makes the browser leave the page to show the file.
  useEffect(() => {
    const over = (e: DragEvent) => e.preventDefault();
    const drop = (e: DragEvent) => {
      e.preventDefault();
      void load(e.dataTransfer?.files[0]);
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
    // `load` only touches refs and state setters, so the first one serves for the sheet's whole life.
  }, []);

  useEffect(() => {
    if (!picture) return;
    const frame = requestAnimationFrame(() => canvas.current && draw(canvas.current, picture, mode, contrast, brightness, picture.fine, picture.wide));
    return () => cancelAnimationFrame(frame);
  }, [picture, mode, contrast, brightness]);

  return (
    <div className="flex flex-col gap-3">
      <label className="press-sm flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-card border border-dashed border-line-strong px-4 py-3 text-center text-sm font-medium has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary">
        {busy ? <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden /> : <ImageUp className="size-4 shrink-0" aria-hidden />}
        <span className="min-w-0 break-all">{busy ? 'Reading…' : picture ? picture.name : 'Choose a screenshot, or drop it here'}</span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          onChange={(e) => {
            void load(e.target.files?.[0]);
            e.target.value = ''; // the same file can be chosen again
          }}
        />
      </label>
      {error ? <Alert tone="error">{error}</Alert> : null}

      {picture ? (
        <>
          <Pills label="Enhancement" value={mode} options={MODES} onChange={setMode} />
          {mode === 'Original' ? null : (
            <div className="grid gap-x-4 gap-y-1 sm:grid-cols-2">
              <Slider label="Contrast" min={2} max={60} value={contrast} onChange={setContrast} />
              {mode === 'Auto reveal' ? null : <Slider label="Brightness" min={-96} max={96} value={brightness} onChange={setBrightness} />}
            </div>
          )}
          <p className="text-sm text-pretty text-muted">A dealer’s mark reads Dealer ID · Firm · Mobile · Date and a staff member’s reads Staff ID · Name · Department · Date, on a slant. If it is not clear, move Contrast or try another view.</p>
          <div className="max-h-[52dvh] overflow-auto overscroll-contain rounded-card border border-line bg-tint">
            <canvas ref={canvas} role="img" aria-label={`${mode} view of ${picture.name}`} className={actualSize ? 'max-w-none' : 'h-auto w-full'} />
          </div>
        </>
      ) : null}
      {footerEl
        ? createPortal(
            <DialogActions>
              {picture ? (
                <Button variant="outline" aria-pressed={actualSize} onClick={() => setActualSize((v) => !v)}>
                  {actualSize ? 'Fit to width' : 'Actual size'}
                </Button>
              ) : null}
              <Button onClick={onClose}>Close</Button>
            </DialogActions>,
            footerEl,
          )
        : null}
    </div>
  );
}

function Slider({ label, min, max, value, onChange }: { label: string; min: number; max: number; value: number; onChange: (v: number) => void }) {
  return (
    <label className="flex items-center gap-3 text-[13px] font-semibold text-ink-2">
      <span className="w-20 shrink-0">{label}</span>
      <input type="range" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-11 min-w-0 flex-1 accent-primary" />
    </label>
  );
}
