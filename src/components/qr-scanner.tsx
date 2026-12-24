'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { CameraOff, Flashlight, FlashlightOff, ImagePlus, Loader2, Play, RefreshCw, SwitchCamera } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { decodeImageFile, nativeDetector, SCALES } from '@/lib/qr/decode-image';
import { loadZXing, toLuma, type ScanKind } from '@/lib/qr/zxing';
import { cn } from '@/lib/utils';

type Phase = 'starting' | 'scanning' | 'error';
export type ErrorKind = 'insecure' | 'denied' | 'no-camera' | 'busy' | 'unknown';
/** What the live track can do. Nothing is drawn for what it does not report (iOS Safari reports neither on many phones). */
type Controls = { torch: boolean; zoom: { one: number; two: number } | null };
type TrackCapabilities = { torch?: boolean; zoom?: { min: number; max: number } };

const NO_CONTROLS: Controls = { torch: false, zoom: null };

/** The four viewfinder corners. */
const CORNERS = [
  '-top-0.5 -left-0.5 rounded-tl-field border-t-[3px] border-l-[3px]',
  '-top-0.5 -right-0.5 rounded-tr-field border-t-[3px] border-r-[3px]',
  '-bottom-0.5 -left-0.5 rounded-bl-field border-b-[3px] border-l-[3px]',
  '-bottom-0.5 -right-0.5 rounded-br-field border-b-[3px] border-r-[3px]',
] as const;

/** How long the lock-on (corners tighten and turn green) shows before the result is handed over. */
const LOCK_MS = 160;

/** Set only when the person taps Switch camera. */
const CAMERA_KEY = 'indfurn.camera.choice';

const ERROR_COPY: Record<ErrorKind, { title: string; body: string }> = {
  insecure: {
    title: 'Camera unavailable',
    body: 'Open the app from its secure link, or choose a photo.',
  },
  denied: {
    title: 'Camera access required',
    body: 'Allow camera access in your browser settings, then select Retry camera.',
  },
  'no-camera': { title: 'No camera found', body: 'This device has no usable camera. Choose a photo instead.' },
  busy: { title: 'Camera is in use', body: 'Close the other app or browser tab that is using the camera, then tap Retry camera.' },
  unknown: { title: 'Unable to start the camera', body: 'Tap Retry camera, or choose a photo.' },
};

function classify(e: unknown): ErrorKind {
  const text = `${e instanceof Error ? `${e.name} ${e.message}` : String(e)}`;
  if (/notallowed|permission|denied|dismissed/i.test(text)) return 'denied';
  if (/securityerror|secure context|insecure/i.test(text)) return 'insecure';
  if (/notfound|devicesnotfound|overconstrained|no camera/i.test(text)) return 'no-camera';
  if (/notreadable|trackstart|could not start video|in use|abort/i.test(text)) return 'busy';
  return 'unknown';
}

function rememberedCamera(): string | null {
  try {
    return window.localStorage.getItem(CAMERA_KEY);
  } catch {
    return null;
  }
}

/**
 * The rear camera by preference, never `exact` facingMode (iOS Safari and installed apps throw OverconstrainedError on it),
 * then any camera at all. A refused permission is not retried: a second request cannot succeed and may prompt again.
 */
async function openCamera(deviceId: string | null): Promise<MediaStream> {
  const size = { width: { ideal: 1280 }, height: { ideal: 720 } };
  const plans: MediaStreamConstraints[] = [
    ...(deviceId ? [{ video: { deviceId: { exact: deviceId }, ...size }, audio: false }] : []),
    { video: { facingMode: { ideal: 'environment' }, ...size }, audio: false },
    { video: true, audio: false },
  ];
  let last: unknown;
  for (const plan of plans) {
    try {
      return await navigator.mediaDevices.getUserMedia(plan);
    } catch (e) {
      last = e;
      if (classify(e) === 'denied') break;
    }
  }
  throw last;
}

/** The scan box as a share of the picture. An ID card barcode needs a wide, short box; a QR needs height too. */
function scanBox(width: number, height: number, mode: ScanKind) {
  if (mode === 'id') return { w: 0.9, h: Math.min(height * 0.8, width * 0.55) / height };
  const side = Math.min(width, height) * 0.7;
  return { w: side / width, h: side / height };
}

/**
 * Camera QR scanner with a photo / screenshot fallback. Decoding stays on the device (BarcodeDetector where the browser has
 * it, else the bundled ZXing); frames and pictures are never uploaded.
 *
 * Camera: our own <video> with autoplay, muted and playsinline set before the stream is attached (WebKit closes or blacks out
 * the preview otherwise). Each start owns its stream; a start that was superseded (Strict Mode, unmount, switch) stops only
 * the stream it opened. A track the system ends (app sent to the background) is reopened when the page is visible again.
 */
export function QrScanner({
  onResult,
  continuous = false,
  mode = 'qr',
  className,
  onCameraState,
  fallbackTitle,
}: {
  onResult: (text: string) => void;
  /** Told when the live camera starts or fails (and why), so the page can offer a typed lookup instead. */
  onCameraState?: (state: 'scanning' | ErrorKind) => void;
  /** Heading of what is offered when scanning does not work, beside "Choose a photo". */
  fallbackTitle?: string;
  continuous?: boolean;
  /** 'qr' = QR stickers only (square box). 'id' = staff ID cards: QR plus 1D barcodes in a wide box. */
  mode?: ScanKind;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastHit = useRef({ text: '', at: 0 });
  const stopped = useRef(false); // a single-shot scanner has its result
  const photoRunning = useRef(false);
  const lockTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onResultRef = useRef(onResult);
  const stateRef = useRef(onCameraState);
  useEffect(() => {
    onResultRef.current = onResult;
    stateRef.current = onCameraState;
  }, [onResult, onCameraState]);

  const [request, setRequest] = useState<{ deviceId: string | null; n: number }>({ deviceId: null, n: 0 });
  const [phase, setPhase] = useState<Phase>('starting');
  const [errorKind, setErrorKind] = useState<ErrorKind>('unknown');
  const [needsTap, setNeedsTap] = useState(false);
  /** The camera has not answered for a while (a permission prompt left open, a stuck driver). */
  const [slow, setSlow] = useState(false);
  const [cameras, setCameras] = useState<string[]>([]);
  const [controls, setControls] = useState<Controls>(NO_CONTROLS);
  const [torchOn, setTorchOn] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [box, setBox] = useState<{ w: number; h: number } | null>(null);
  const [locked, setLocked] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoMessage, setPhotoMessage] = useState<string | null>(null);

  useEffect(() => {
    if (phase === 'scanning') stateRef.current?.('scanning');
    else if (phase === 'error') stateRef.current?.(errorKind);
  }, [phase, errorKind]);

  // "Retry camera" is answered in the same place: a refusal comes back within a frame, too fast to be seen as a try.
  const [retrying, setRetrying] = useState(false);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (retryTimer.current && clearTimeout(retryTimer.current)), []);
  function retry() {
    setRetrying(true);
    restart();
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = setTimeout(() => setRetrying(false), 900);
  }

  const restart = useCallback((deviceId: string | null = null) => setRequest((r) => ({ deviceId, n: r.n + 1 })), []);

  useEffect(() => {
    setSlow(false);
    if (phase !== 'starting') return;
    const t = setTimeout(() => setSlow(true), 6000);
    return () => clearTimeout(t);
  }, [phase, request]);

  const handleDecode = useCallback(
    (text: string) => {
      const now = Date.now();
      if (text === lastHit.current.text && now - lastHit.current.at < 2500) return; // same code still in view
      lastHit.current = { text, at: now };
      if (!continuous) {
        stopped.current = true;
        videoRef.current?.pause();
      }
      // Lock-on: the corners tighten and turn green, a 30ms tick where the phone supports it, then the result is handed over.
      setLocked(true);
      try {
        navigator.vibrate?.(30);
      } catch {
        /* not allowed here */
      }
      if (lockTimer.current) clearTimeout(lockTimer.current);
      lockTimer.current = setTimeout(() => {
        onResultRef.current(text);
        if (continuous) lockTimer.current = setTimeout(() => setLocked(false), 420);
      }, LOCK_MS);
    },
    [continuous],
  );

  useEffect(
    () => () => {
      if (lockTimer.current) clearTimeout(lockTimer.current);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    let stream: MediaStream | null = null;
    let frameTimer: ReturnType<typeof setTimeout> | null = null;
    const video = videoRef.current;
    stopped.current = false;
    setPhase('starting');
    setNeedsTap(false);
    setControls(NO_CONTROLS);
    setTorchOn(false);
    setZoomed(false);
    setLocked(false);
    setBox(null);

    const fail = (kind: ErrorKind) => {
      setErrorKind(kind);
      setPhase('error');
    };

    async function readFrames(el: HTMLVideoElement) {
      const native = await nativeDetector(mode);
      let useNative = native !== null;
      const zxing = useNative ? null : await loadZXing(mode, false);
      let fallback = zxing;
      const canvas = document.createElement('canvas');
      const context = canvas.getContext('2d', { willReadFrequently: true });
      if (!context) return fail('unknown');

      let frame = 0;
      const tick = async () => {
        if (cancelled) return;
        const { videoWidth: vw, videoHeight: vh } = el;
        if (vw && vh && !el.paused && !stopped.current && !photoRunning.current) {
          const share = scanBox(vw, vh, mode);
          const sw = Math.floor(vw * share.w);
          const sh = Math.floor(vh * share.h);
          // The browser's reader gets one good size; ZXing gets a different size each frame (see SCALES).
          const scale = Math.min(1, 800 / Math.max(sw, sh)) * (useNative ? 1 : SCALES[frame++ % SCALES.length]);
          canvas.width = Math.round(sw * scale);
          canvas.height = Math.round(sh * scale);
          context.drawImage(el, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, canvas.width, canvas.height);
          let text: string | null = null;
          try {
            if (useNative && native) text = (await native.detect(canvas))[0]?.rawValue ?? null;
            else if (fallback) text = fallback(toLuma(context.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height), canvas.width, canvas.height);
          } catch {
            // A native detector that throws is not tried again.
            useNative = false;
            fallback ??= await loadZXing(mode, false);
          }
          if (text && !cancelled && !stopped.current) handleDecode(text);
        }
        if (!cancelled) frameTimer = setTimeout(() => void tick(), mode === 'id' ? 66 : 100);
      };
      void tick();
    }

    async function start() {
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !video) return fail('insecure');
      let opened: MediaStream;
      try {
        opened = await openCamera(request.deviceId ?? rememberedCamera());
      } catch (e) {
        if (!cancelled) fail(classify(e));
        return;
      }
      if (cancelled) return opened.getTracks().forEach((t) => t.stop()); // superseded while the camera was opening
      stream = opened;
      streamRef.current = opened;

      video.muted = true;
      video.autoplay = true;
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.srcObject = opened;

      const track = opened.getVideoTracks()[0];
      track.onended = () => {
        if (!cancelled && document.visibilityState === 'visible') restart(request.deviceId);
      };

      try {
        await video.play();
      } catch (e) {
        // AbortError: the source changed under us. Anything else (autoplay refused, Low Power Mode) needs one tap.
        if (!cancelled && !(e instanceof Error && e.name === 'AbortError')) setNeedsTap(true);
      }
      if (cancelled) return;
      setPhase('scanning');

      const caps = (track.getCapabilities?.() ?? {}) as TrackCapabilities;
      const one = caps.zoom ? Math.max(1, caps.zoom.min) : 1;
      setControls({ torch: caps.torch === true, zoom: caps.zoom && caps.zoom.max >= one * 2 ? { one, two: one * 2 } : null });

      const devices = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (!cancelled) setCameras(devices.filter((d) => d.kind === 'videoinput' && d.deviceId).map((d) => d.deviceId));
      if (!cancelled) await readFrames(video);
    }

    // The system can end or pause the camera while the app is in the background (iOS does both).
    const onVisible = () => {
      if (cancelled || document.visibilityState !== 'visible' || !stream) return;
      if (stream.getVideoTracks()[0]?.readyState === 'ended') restart(request.deviceId);
      else if (!stopped.current) void video?.play().catch(() => setNeedsTap(true));
    };
    document.addEventListener('visibilitychange', onVisible);

    // Deferred one task, so Strict Mode's throwaway mount never asks for the camera at all.
    const startTimer = setTimeout(() => void start().catch(() => !cancelled && fail('unknown')), 0);

    return () => {
      cancelled = true;
      clearTimeout(startTimer);
      if (frameTimer) clearTimeout(frameTimer);
      document.removeEventListener('visibilitychange', onVisible);
      stream?.getTracks().forEach((t) => {
        t.onended = null;
        t.stop();
      });
      if (stream && video?.srcObject === stream) video.srcObject = null;
      if (streamRef.current === stream) streamRef.current = null;
    };
  }, [request, mode, handleDecode, restart]);

  /** Torch and zoom are track constraints TypeScript does not know yet. A refusal removes the button. */
  async function applyTrack(setting: { torch?: boolean; zoom?: number }) {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return false;
    try {
      await track.applyConstraints({ advanced: [setting as MediaTrackConstraintSet] });
      return true;
    } catch {
      return false;
    }
  }

  async function toggleTorch() {
    if (await applyTrack({ torch: !torchOn })) setTorchOn(!torchOn);
    else setControls((c) => ({ ...c, torch: false }));
  }

  async function setZoom(two: boolean) {
    if (!controls.zoom) return;
    if (await applyTrack({ zoom: two ? controls.zoom.two : controls.zoom.one })) setZoomed(two);
    else setControls((c) => ({ ...c, zoom: null }));
  }

  function switchCamera() {
    const current = streamRef.current?.getVideoTracks()[0]?.getSettings().deviceId ?? '';
    const next = cameras[(cameras.indexOf(current) + 1) % cameras.length];
    try {
      window.localStorage.setItem(CAMERA_KEY, next);
    } catch {
      /* storage blocked */
    }
    restart(next);
  }

  async function scanPicture(file: File | undefined) {
    if (!file) return;
    photoRunning.current = true;
    setPhotoBusy(true);
    setPhotoMessage(null);
    try {
      const text = await decodeImageFile(file, mode);
      if (text) {
        lastHit.current = { text, at: Date.now() };
        onResultRef.current(text); // the same handler, and so the same checks, as a camera read
      } else {
        setPhotoMessage(mode === 'id' ? 'No QR code or barcode found in this image' : 'No QR code found in this image');
      }
    } catch {
      setPhotoMessage('Unable to open that file. Please choose a photo or screenshot.');
    } finally {
      photoRunning.current = false;
      setPhotoBusy(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  }

  const photoButton = (
    <Button variant="outline" onClick={() => fileInput.current?.click()} disabled={photoBusy} className="h-auto min-h-11 px-4 py-2 whitespace-normal">
      {photoBusy ? <Loader2 className="animate-spin" aria-hidden /> : <ImagePlus aria-hidden />} {photoBusy ? 'Reading image…' : 'Choose a photo'}
    </Button>
  );
  const overlayButton = 'glass-scrim inline-flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-3 text-sm font-semibold text-on-scrim';

  return (
    <div className={className}>
      {/* The video stays in the page in every phase: it must exist, with its attributes, before a stream is attached. */}
      <div data-live-camera={phase === 'error' ? undefined : ''} className={cn('relative min-h-72 w-full items-center overflow-hidden rounded-card bg-scrim', phase === 'error' ? 'hidden' : 'flex')}>
        <div className="relative w-full">
          <video
            ref={videoRef}
            autoPlay
            muted
            playsInline
            aria-label="Camera preview"
            className="block h-auto w-full"
            onLoadedMetadata={(e) => setBox(scanBox(e.currentTarget.videoWidth, e.currentTarget.videoHeight, mode))}
            onResize={(e) => e.currentTarget.videoWidth && setBox(scanBox(e.currentTarget.videoWidth, e.currentTarget.videoHeight, mode))}
          />
          {box && phase === 'scanning' ? (
            <div aria-hidden className="pointer-events-none absolute inset-0 grid place-items-center">
              <div
                className={cn(
                  'relative shadow-[0_0_0_100vmax_color-mix(in_srgb,var(--scrim)_50%,transparent)] transition-transform duration-[180ms] ease-[var(--ease-arch)] motion-reduce:transition-none',
                  locked && 'scale-[0.94] motion-reduce:scale-100',
                )}
                style={{ width: `${box.w * 100}%`, height: `${box.h * 100}%` }}
              >
                {CORNERS.map((c) => (
                  <span key={c} className={cn('absolute size-8 transition-colors duration-[180ms]', c, locked ? 'border-scan-ok' : 'border-on-scrim')} />
                ))}
              </div>
            </div>
          ) : null}
        </div>
        {locked ? (
          <span role="status" className="sr-only">
            Code found
          </span>
        ) : null}
        {phase === 'starting' ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm text-on-scrim/85">
            <span className="flex items-center gap-2" role="status">
              <Loader2 className="size-4 animate-spin" aria-hidden /> Starting camera…
            </span>
            {slow ? (
              <button type="button" className={overlayButton} onClick={() => restart()}>
                <RefreshCw className="size-4" aria-hidden /> Retry camera
              </button>
            ) : null}
          </div>
        ) : null}
        {needsTap ? (
          <div className="absolute inset-0 grid place-items-center">
            <button type="button" className={overlayButton} onClick={() => void videoRef.current?.play().then(() => setNeedsTap(false))}>
              <Play className="size-4" aria-hidden /> Start camera
            </button>
          </div>
        ) : null}
        {phase === 'scanning' && (controls.torch || controls.zoom) ? (
          <div className="absolute inset-x-0 bottom-3 flex justify-center gap-2">
            {controls.torch ? (
              <button type="button" className={overlayButton} aria-pressed={torchOn} aria-label="Torch" onClick={() => void toggleTorch()}>
                {torchOn ? <Flashlight className="size-4 text-scan-ok" aria-hidden /> : <FlashlightOff className="size-4" aria-hidden />}
              </button>
            ) : null}
            {controls.zoom
              ? [false, true].map((two) => (
                  <button key={String(two)} type="button" className={cn(overlayButton, zoomed === two && 'text-scan-ok')} aria-pressed={zoomed === two} aria-label={two ? 'Zoom 2 times' : 'Zoom 1 time'} onClick={() => void setZoom(two)}>
                    {two ? '2×' : '1×'}
                  </button>
                ))
              : null}
          </div>
        ) : null}
      </div>

      {phase === 'error' ? (
        <div className="flex min-h-72 flex-col items-center justify-center gap-3 rounded-card bg-scrim px-3 py-6 text-center text-on-scrim" role="alert">
          <CameraOff className="size-8 text-on-scrim/70" aria-hidden />
          <div>
            <p className="font-semibold">{ERROR_COPY[errorKind].title}</p>
            <p className="mt-1 text-sm text-pretty text-on-scrim/70">{ERROR_COPY[errorKind].body}</p>
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {photoButton}
            {errorKind === 'insecure' ? null : (
              <Button onClick={retry} disabled={retrying}>
                {retrying ? <Loader2 className="animate-spin" aria-hidden /> : <RefreshCw aria-hidden />} {retrying ? 'Starting camera…' : 'Retry camera'}
              </Button>
            )}
          </div>
        </div>
      ) : null}

      {phase === 'error' ? null : (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {fallbackTitle ? <h2 className="mr-auto text-[15px] font-semibold text-ink">{fallbackTitle}</h2> : null}
          {photoButton}
          {phase === 'scanning' && cameras.length > 1 ? (
            <Button variant="outline" onClick={switchCamera}>
              <SwitchCamera aria-hidden /> Switch camera
            </Button>
          ) : null}
        </div>
      )}
      <input ref={fileInput} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-label="Choose a photo or screenshot of a QR code" onChange={(e) => void scanPicture(e.target.files?.[0])} />
      {photoMessage ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {photoMessage}
        </p>
      ) : null}
    </div>
  );
}
