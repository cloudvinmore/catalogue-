'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { CameraOff, ImagePlus, Loader2, RefreshCw, SwitchCamera } from 'lucide-react';
import type { Html5Qrcode } from 'html5-qrcode';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

type Phase = 'starting' | 'scanning' | 'error';
export type ErrorKind = 'insecure' | 'denied' | 'no-camera' | 'busy' | 'unknown';
type Camera = { id: string; label: string };
type Box = { top: number; left: number; width: number; height: number };

/** The four viewfinder corners (drawn by us; html5-qrcode's own white-then-green bars are hidden, its dim mask is kept). */
const CORNERS = [
  '-top-0.5 -left-0.5 rounded-tl-field border-t-[3px] border-l-[3px]',
  '-top-0.5 -right-0.5 rounded-tr-field border-t-[3px] border-r-[3px]',
  '-bottom-0.5 -left-0.5 rounded-bl-field border-b-[3px] border-l-[3px]',
  '-bottom-0.5 -right-0.5 rounded-br-field border-b-[3px] border-r-[3px]',
] as const;

/** How long the lock-on (corners tighten and turn green) shows before the result is handed over. */
const LOCK_MS = 160;

const CAMERA_KEY = 'indfurn.camera';

const ERROR_COPY: Record<ErrorKind, { title: string; body: string }> = {
  insecure: {
    title: 'Camera needs a secure page',
    body: 'Browsers only allow the camera on a secure (https://) address, so it is blocked on this network link. Open the app from its secure link, scan from a photo, or type the code instead.',
  },
  denied: {
    title: 'Camera permission is off',
    body: 'Camera access lets you scan {WHAT} instantly. Turn it back on: tap the lock or settings icon next to the address, set Camera to Allow (on an installed app: phone Settings > the browser > Camera), then tap Retry camera.',
  },
  'no-camera': {
    title: 'No camera found',
    body: 'This device has no usable camera. Scan from a photo instead.',
  },
  busy: {
    title: 'Camera is in use',
    body: 'Another app or browser tab is using the camera. Close it, then tap Retry camera.',
  },
  unknown: {
    title: 'Camera could not start',
    body: 'Tap Retry camera, or scan from a photo.',
  },
};

function classify(e: unknown): ErrorKind {
  const text = `${e instanceof Error ? `${e.name} ${e.message}` : String(e)}`;
  if (/notallowed|permission|denied|dismissed/i.test(text)) return 'denied';
  if (/securityerror|secure context|insecure/i.test(text)) return 'insecure';
  if (/notfound|devicesnotfound|no camera|requested device not found/i.test(text)) return 'no-camera';
  if (/notreadable|trackstart|could not start video|in use|abort/i.test(text)) return 'busy';
  return 'unknown';
}

type Formats = typeof import('html5-qrcode').Html5QrcodeSupportedFormats;

/** QR always; for ID cards also every common 1D barcode (the staff ID is printed as Code 128, but cards vary). */
function formatsFor(wide: boolean, F: Formats) {
  return wide ? [F.QR_CODE, F.CODE_128, F.CODE_39, F.CODE_93, F.CODABAR, F.EAN_13, F.EAN_8, F.ITF] : [F.QR_CODE];
}

/** Phone photos are huge; decoding is far more reliable on a ~1600px copy. */
async function downscale(file: File, max = 1600): Promise<File> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
    if (scale === 1) return file;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, 'image/png'));
    return blob ? new File([blob], 'qr.png', { type: 'image/png' }) : file;
  } catch {
    return file;
  }
}

/**
 * Camera QR scanner built on html5-qrcode.
 *
 * Lifecycle: every start/stop goes through ONE promise queue, so React 19 Strict Mode's
 * mount -> unmount -> mount (and fast route changes) can never run two camera sessions at once or
 * leave the camera locked. A fresh Html5Qrcode is created per start and always stopped + cleared.
 *
 * Camera choice: rear camera first, then any camera (laptops), then the front camera; the last
 * working camera is remembered. Switching is offered when the device has more than one.
 * Fallbacks: friendly error panel with Retry, and "Scan from photo" (scanFile) when live video is impossible.
 */
export function QrScanner({
  onResult,
  continuous = false,
  mode = 'qr',
  className,
  onCameraState,
}: {
  onResult: (text: string) => void;
  /** Told when the live camera starts or fails (and why), so the page can offer a typed lookup instead. */
  onCameraState?: (state: 'scanning' | ErrorKind) => void;
  continuous?: boolean;
  /** 'qr' = QR stickers only (square box). 'id' = staff ID cards: QR plus 1D barcodes (Code 128/39/93, Codabar, EAN, ITF) in a wide box. */
  mode?: 'qr' | 'id';
  className?: string;
}) {
  const reactId = useId().replace(/:/g, '');
  const viewId = `qr-view-${reactId}`;
  const fileViewId = `qr-file-${reactId}`;

  const onResultRef = useRef(onResult);
  const continuousRef = useRef(continuous);
  const modeRef = useRef(mode);
  useEffect(() => {
    onResultRef.current = onResult;
    continuousRef.current = continuous;
    modeRef.current = mode;
  }, [onResult, continuous, mode]);

  const queue = useRef<Promise<void>>(Promise.resolve());
  const activeScanner = useRef<Html5Qrcode | null>(null);
  const generation = useRef(0); // bumps on unmount / retry so stale starts abandon themselves
  const lastHit = useRef({ text: '', at: 0 });
  const fileInput = useRef<HTMLInputElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [phase, setPhase] = useState<Phase>('starting');
  const [errorKind, setErrorKind] = useState<ErrorKind>('unknown');
  const [cameras, setCameras] = useState<Camera[]>([]);
  const [currentCamera, setCurrentCamera] = useState<string | null>(null);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [box, setBox] = useState<Box | null>(null);
  const [locked, setLocked] = useState(false);

  const stateRef = useRef(onCameraState);
  useEffect(() => {
    stateRef.current = onCameraState;
  }, [onCameraState]);
  useEffect(() => {
    if (phase === 'scanning') stateRef.current?.('scanning');
    else if (phase === 'error') stateRef.current?.(errorKind);
  }, [phase, errorKind]);

  const enqueue = useCallback((job: () => Promise<void>) => {
    queue.current = queue.current.then(job, job);
    return queue.current;
  }, []);

  const handleDecode = useCallback((text: string) => {
    const now = Date.now();
    if (text === lastHit.current.text && now - lastHit.current.at < 2500) return; // same frame burst
    lastHit.current = { text, at: now };
    const s = activeScanner.current;
    if (!continuousRef.current && s?.isScanning) void s.pause(true);
    // Lock-on: the corners tighten and turn green, a 30ms tick where the phone supports it, then the result is handed over.
    setLocked(true);
    try {
      navigator.vibrate?.(30);
    } catch {
      /* not allowed here */
    }
    if (lockTimer.current) clearTimeout(lockTimer.current);
    lockTimer.current = setTimeout(() => {
      lockTimer.current = null;
      onResultRef.current(text);
      if (continuousRef.current) setTimeout(() => setLocked(false), 420);
    }, LOCK_MS);
  }, []);

  // Where html5-qrcode put its scan box: the clear middle of its shaded region (rect minus the dim borders), relative to our frame.
  const measureBox = useCallback(() => {
    const outer = frame.current;
    const region = outer?.querySelector<HTMLElement>('#qr-shaded-region');
    if (!outer || !region) return setBox(null);
    const o = outer.getBoundingClientRect();
    const r = region.getBoundingClientRect();
    const cs = getComputedStyle(region);
    const top = r.top - o.top + parseFloat(cs.borderTopWidth);
    const left = r.left - o.left + parseFloat(cs.borderLeftWidth);
    setBox({ top, left, width: region.clientWidth, height: region.clientHeight });
  }, []);

  useEffect(() => {
    if (phase !== 'scanning') {
      setBox(null);
      return;
    }
    setLocked(false);
    const raf = requestAnimationFrame(measureBox);
    const ro = new ResizeObserver(() => measureBox());
    if (frame.current) ro.observe(frame.current);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
    };
  }, [phase, measureBox]);

  useEffect(
    () => () => {
      if (lockTimer.current) clearTimeout(lockTimer.current);
    },
    [],
  );

  const stopNow = useCallback(async () => {
    const s = activeScanner.current;
    activeScanner.current = null;
    if (!s) return;
    try {
      if (s.isScanning) await s.stop();
    } catch {
      /* already stopped */
    }
    try {
      s.clear();
    } catch {
      /* element already gone */
    }
  }, []);

  const startNow = useCallback(
    async (gen: number, preferredId?: string) => {
      if (gen !== generation.current) return;
      setPhase('starting');
      await stopNow();

      if (typeof window === 'undefined' || !window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
        setErrorKind('insecure');
        setPhase('error');
        return;
      }
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
      if (gen !== generation.current) return;

      const wide = modeRef.current === 'id';
      const config = {
        fps: wide ? 15 : 10,
        // A horizontal 1D barcode needs a wide, short box; a QR needs height too, so the box is wide but not thin.
        qrbox: (w: number, h: number) => {
          if (wide) return { width: Math.floor(w * 0.9), height: Math.floor(Math.min(h * 0.8, w * 0.55)) };
          const side = Math.floor(Math.min(w, h) * 0.7);
          return { width: side, height: side };
        },
      };
      const formats = formatsFor(wide, Html5QrcodeSupportedFormats);
      const attempt = async (cameraConfig: string | MediaTrackConstraints) => {
        const scanner = new Html5Qrcode(viewId, { formatsToSupport: formats, verbose: false, useBarCodeDetectorIfSupported: true });
        activeScanner.current = scanner;
        try {
          await scanner.start(cameraConfig, config, handleDecode, () => {});
        } catch (e) {
          await stopNow();
          throw e;
        }
        if (gen !== generation.current) {
          await stopNow(); // unmounted (or retried) while the camera was opening
          return false;
        }
        return true;
      };

      let remembered: string | null = null;
      try {
        remembered = window.localStorage.getItem(CAMERA_KEY);
      } catch {
        /* storage blocked */
      }

      let lastError: unknown = null;
      const plans: (() => Promise<string | MediaTrackConstraints | null>)[] = [];
      if (preferredId) plans.push(async () => preferredId);
      else {
        if (remembered) plans.push(async () => remembered);
        plans.push(async () => ({ facingMode: 'environment' }));
        plans.push(async () => {
          const list = await Html5Qrcode.getCameras().catch(() => []);
          const rear = list.find((c) => /back|rear|environment/i.test(c.label)) ?? list[0];
          return rear ? rear.id : null;
        });
        plans.push(async () => ({ facingMode: 'user' }));
      }

      for (const plan of plans) {
        if (gen !== generation.current) return;
        const cameraConfig = await plan();
        if (cameraConfig === null) continue;
        try {
          const ok = await attempt(cameraConfig);
          if (!ok) return;
          lastError = null;
          break;
        } catch (e) {
          lastError = e;
          const kind = classify(e);
          if (kind === 'denied' || kind === 'insecure') break; // retrying other cameras cannot help
        }
      }

      if (lastError !== null || !activeScanner.current) {
        if (gen === generation.current) {
          setErrorKind(lastError ? classify(lastError) : 'no-camera');
          setPhase('error');
        }
        return;
      }

      setPhase('scanning');
      const settings = activeScanner.current.getRunningTrackSettings();
      const deviceId = typeof settings.deviceId === 'string' ? settings.deviceId : null;
      setCurrentCamera(deviceId);
      if (deviceId) {
        try {
          window.localStorage.setItem(CAMERA_KEY, deviceId);
        } catch {
          /* storage blocked */
        }
      }
      // labels only exist once permission was granted, so list cameras after a successful start
      const list = await Html5Qrcode.getCameras().catch(() => []);
      if (gen === generation.current) setCameras(list.map((c, i) => ({ id: c.id, label: c.label || `Camera ${i + 1}` })));
    },
    [handleDecode, stopNow, viewId],
  );

  const start = useCallback(
    (preferredId?: string) => {
      generation.current += 1;
      const gen = generation.current;
      return enqueue(() => startNow(gen, preferredId));
    },
    [enqueue, startNow],
  );

  useEffect(() => {
    void start();
    return () => {
      generation.current += 1; // abandon any in-flight start
      void enqueue(stopNow);
    };
  }, [start, enqueue, stopNow]);

  function switchCamera() {
    if (cameras.length < 2) return;
    const index = cameras.findIndex((c) => c.id === currentCamera);
    const next = cameras[(index + 1) % cameras.length];
    void start(next.id);
  }

  async function scanPhoto(file: File | undefined) {
    if (!file) return;
    setPhotoBusy(true);
    setPhotoMessage(null);
    const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import('html5-qrcode');
    const fileScanner = new Html5Qrcode(fileViewId, { formatsToSupport: formatsFor(modeRef.current === 'id', Html5QrcodeSupportedFormats), verbose: false });
    try {
      const text = await fileScanner.scanFile(await downscale(file), false);
      lastHit.current = { text: '', at: 0 };
      onResultRef.current(text);
    } catch {
      setPhotoMessage('No code found in that photo. Fill the frame with the barcode or QR code, keep it sharp and well lit, and try again.');
    } finally {
      try {
        fileScanner.clear();
      } catch {
        /* nothing rendered */
      }
      setPhotoBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  // Only the sign-in scanner reads ID cards; product screens scan product and box stickers.
  const base = ERROR_COPY[errorKind];
  const copy = { ...base, body: base.body.replace('{WHAT}', mode === 'id' ? 'stickers and ID cards' : 'product and box stickers') };

  return (
    <div className={className}>
      <div ref={frame} className="relative min-h-72 w-full overflow-hidden rounded-card bg-scrim">
        {/* html5-qrcode owns this element; React never renders children into it */}
        {/* natural aspect ratio: html5-qrcode maps its scan box assuming the video is not cropped */}
        {/* its corner bars are hidden (our corners replace them); its dim mask around the box stays */}
        <div id={viewId} className="w-full [&_#qr-shaded-region>div]:!hidden [&_video]:!h-auto [&_video]:!w-full" />
        {box && phase === 'scanning' ? (
          <div
            aria-hidden
            className={cn(
              'pointer-events-none absolute transition-transform duration-[180ms] ease-[var(--ease-arch)] motion-reduce:transition-none',
              locked && 'scale-[0.94] motion-reduce:scale-100',
            )}
            style={{ top: box.top, left: box.left, width: box.width, height: box.height }}
          >
            {CORNERS.map((c) => (
              <span key={c} className={cn('absolute size-8 transition-colors duration-[180ms]', c, locked ? 'border-scan-ok' : 'border-on-scrim')} />
            ))}
          </div>
        ) : null}
        {locked ? (
          <span role="status" className="sr-only">
            Code found
          </span>
        ) : null}
        {phase === 'starting' ? (
          <div className="absolute inset-0 grid place-items-center text-sm text-on-scrim/85" role="status">
            <span className="flex items-center gap-2">
              <Loader2 className="size-4 animate-spin" /> Starting camera
            </span>
          </div>
        ) : null}
        {phase === 'error' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-scrim p-6 text-center text-on-scrim" role="alert">
            <CameraOff className="size-8 text-on-scrim/70" />
            <div>
              <p className="font-semibold">{copy.title}</p>
              <p className="mt-1 text-sm text-on-scrim/70">{copy.body}</p>
            </div>
            <Button onClick={() => void start()}>
              <RefreshCw /> Retry camera
            </Button>
          </div>
        ) : null}
      </div>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={photoBusy}>
          {photoBusy ? <Loader2 className="animate-spin" /> : <ImagePlus />} Scan from photo
        </Button>
        {phase === 'scanning' && cameras.length > 1 ? (
          <Button variant="outline" onClick={switchCamera}>
            <SwitchCamera /> Switch camera
          </Button>
        ) : null}
        <input ref={fileInput} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-label="Choose a photo of a QR code" onChange={(e) => void scanPhoto(e.target.files?.[0])} />
      </div>
      {photoMessage ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {photoMessage}
        </p>
      ) : null}
      <div id={fileViewId} className="hidden" aria-hidden />
    </div>
  );
}
