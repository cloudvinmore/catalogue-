'use client';

import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import {
  Box,
  Camera,
  CameraOff,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  MoreVertical,
  Play,
  RefreshCw,
  Rotate3d,
  RotateCcw,
  ScanQrCode,
  SlidersHorizontal,
  Snowflake,
  Unlock,
  Video,
  X,
} from 'lucide-react';
import { RoomEditDrawer } from '@/components/ar/room-edit-drawer';
import { RoomPhotoPreview } from '@/components/ar/room-photo-preview';
import { RoomThreeStage, type RoomThreeStageHandle } from '@/components/ar/room-three-stage';
import { RefTag } from '@/components/dealer/ref-tag';
import {
  captureRoomPhoto,
  freezeVideoFrame,
  type CapturedRoomPhoto,
  type RoomPhotoProductMeta,
  type RoomPhotoStyle,
} from '@/lib/ar/capture-room-photo';
import {
  applyPinchAnchor,
  applyScreenDrag,
  clampScale,
  createDefaultRoomTransform,
  type RoomTransform,
} from '@/lib/ar/room-studio-math';
import { cn } from '@/lib/utils';

type CameraPhase = 'starting' | 'live' | 'frozen' | 'error';
type CameraErrorKind = 'insecure' | 'denied' | 'no-camera' | 'busy' | 'unknown';

const CAMERA_ERRORS: Record<CameraErrorKind, { title: string; body: string; retryable: boolean }> = {
  insecure: {
    title: 'Camera unavailable',
    body: 'Open the app on a secure link (HTTPS) to use the live room camera.',
    retryable: false,
  },
  denied: {
    title: 'Camera access needed',
    body: 'Allow camera access in your browser settings, then tap Retry camera.',
    retryable: true,
  },
  'no-camera': {
    title: 'No rear camera found',
    body: 'Open this page on a phone to view the piece in a room, or return to the 360° studio.',
    retryable: false,
  },
  busy: {
    title: 'Camera is in use',
    body: 'Close any other app or browser tab using the camera, then tap Retry camera.',
    retryable: true,
  },
  unknown: {
    title: 'Camera could not start',
    body: 'Tap Retry camera, or return to the 360° studio.',
    retryable: true,
  },
};

function classifyCameraError(err: unknown): CameraErrorKind {
  const text = err instanceof Error ? `${err.name} ${err.message}` : String(err);
  if (/notallowed|permission|denied|dismissed/i.test(text)) return 'denied';
  if (/securityerror|secure context|insecure/i.test(text)) return 'insecure';
  if (/notfound|devicesnotfound|overconstrained|no camera/i.test(text)) return 'no-camera';
  if (/notreadable|trackstart|could not start video|in use|abort/i.test(text)) return 'busy';
  return 'unknown';
}

async function openRearCamera(): Promise<MediaStream> {
  const plans: MediaStreamConstraints[] = [
    { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
    { video: { facingMode: { ideal: 'environment' } }, audio: false },
    { video: true, audio: false },
  ];
  let last: unknown;
  for (const plan of plans) {
    try {
      return await navigator.mediaDevices.getUserMedia(plan);
    } catch (err) {
      last = err;
      if (classifyCameraError(err) === 'denied') break;
    }
  }
  throw last;
}

type PinchAnchor = {
  startDistance: number;
  startScale: number;
  startMidX: number;
  startMidY: number;
  startX: number;
  startY: number;
};

export type RoomCameraStudioProps = {
  src: string;
  product: RoomPhotoProductMeta;
  /** Anti-leak overlay (RefTag / watermark) when required on marked priced views. */
  overlay?: ReactNode;
  /** True when native WebXR / Scene Viewer / Quick Look Floor AR is supported on this device. */
  canFloorAr: boolean;
  /** Switches to native 1:1 Floor AR. */
  onSwitchToFloorAr: () => void;
  /** Returns to the 360° turntable viewer. */
  onBackTo360: () => void;
  /** Closes the entire 3D/AR modal. */
  onClose: () => void;
};

/**
 * Full-screen (100dvh) Room Camera Studio: instant 0-second furniture placement over the live rear camera feed
 * using a transparent Three.js WebGL stage. Rock-solid locked coordinates with zero floor-tracking drift,
 * top-right ⋮ action menu, clean Photo Capture Mode + Save to Gallery, translucent bottom Edit Drawer,
 * Freeze Room backdrop, Lock Position, and Before / After comparison.
 */
export function RoomCameraStudio({
  src,
  product,
  overlay,
  canFloorAr,
  onSwitchToFloorAr,
  onBackTo360,
  onClose,
}: RoomCameraStudioProps) {
  const stageContainerRef = useRef<HTMLDivElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const threeRef = useRef<RoomThreeStageHandle>(null);
  const frozenCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  const [cameraPhase, setCameraPhase] = useState<CameraPhase>('starting');
  const [cameraError, setCameraError] = useState<CameraErrorKind>('unknown');
  const [needsPlayTap, setNeedsPlayTap] = useState(false);
  const [cameraAttempt, setCameraAttempt] = useState(0);
  const [frozenUrl, setFrozenUrl] = useState<string | null>(null);

  const [modelStatus, setModelStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [modelProgress, setModelProgress] = useState(0.08);

  const [transform, setTransform] = useState<RoomTransform>(createDefaultRoomTransform);
  const transformRef = useRef(transform);
  useEffect(() => {
    transformRef.current = transform;
  }, [transform]);

  const [menuOpen, setMenuOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [photoMode, setPhotoMode] = useState(false);
  const [photoStyle, setPhotoStyle] = useState<RoomPhotoStyle>('clean');
  const [locked, setLocked] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [holdingCompare, setHoldingCompare] = useState(false);
  const [toggledHidden, setToggledHidden] = useState(false);
  const compareDownAtRef = useRef<number>(0);
  const suppressCompareClickRef = useRef(false);
  const [shutterFlash, setShutterFlash] = useState(false);
  const [capturing, setCapturing] = useState(false);
  const [capturedPhoto, setCapturedPhoto] = useState<CapturedRoomPhoto | null>(null);
  const [captureError, setCaptureError] = useState<string | null>(null);

  // Desktop QR helper shown in the camera fallback card when no rear camera exists
  const [fallbackQr, setFallbackQr] = useState<string | null>(null);
  const [showQrInFallback, setShowQrInFallback] = useState(false);

  const hideFurniture = holdingCompare || toggledHidden;

  // Stop every MediaStreamTrack cleanly
  const stopCameraTracks = useCallback(() => {
    const active = streamRef.current;
    if (active) {
      active.getTracks().forEach((track) => {
        track.onended = null;
        track.stop();
      });
      streamRef.current = null;
    }
    const video = videoRef.current;
    if (video && video.srcObject) {
      video.srcObject = null;
    }
  }, []);

  // Revoke any created object URLs on unmount
  useEffect(() => {
    return () => {
      stopCameraTracks();
    };
  }, [stopCameraTracks]);

  useEffect(() => {
    return () => {
      if (capturedPhoto?.url) URL.revokeObjectURL(capturedPhoto.url);
    };
  }, [capturedPhoto]);

  // Camera lifecycle: starts automatically when not frozen; strictly stops every track on close, unmount, OR tab hide (`visibilitychange`)
  useEffect(() => {
    if (cameraPhase === 'frozen') {
      stopCameraTracks();
      return;
    }

    let cancelled = false;
    setCameraPhase('starting');
    setNeedsPlayTap(false);

    const startCamera = async () => {
      if (cancelled || document.hidden) return;
      const video = videoRef.current;
      if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia || !video) {
        setCameraError('insecure');
        setCameraPhase('error');
        return;
      }

      let opened: MediaStream;
      try {
        opened = await openRearCamera();
      } catch (err) {
        if (!cancelled) {
          setCameraError(classifyCameraError(err));
          setCameraPhase('error');
        }
        return;
      }

      if (cancelled || document.hidden) {
        opened.getTracks().forEach((t) => t.stop());
        return;
      }

      streamRef.current = opened;
      video.muted = true;
      video.autoplay = true;
      video.setAttribute('muted', '');
      video.setAttribute('autoplay', '');
      video.setAttribute('playsinline', '');
      video.setAttribute('webkit-playsinline', '');
      video.srcObject = opened;

      const track = opened.getVideoTracks()[0];
      if (track) {
        track.onended = () => {
          if (!cancelled && !document.hidden) {
            setCameraAttempt((n) => n + 1);
          }
        };
      }

      try {
        await video.play();
      } catch (err) {
        if (!cancelled && !(err instanceof Error && err.name === 'AbortError')) {
          setNeedsPlayTap(true);
        }
      }

      if (!cancelled) {
        setCameraPhase('live');
      }
    };

    const onVisibilityChange = () => {
      if (cancelled) return;
      if (document.hidden) {
        // Guardrail 6: Always stop every MediaStreamTrack on tab hide so phones never keep the camera dot active
        stopCameraTracks();
      } else {
        setCameraAttempt((n) => n + 1);
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    // Defer 1 tick for React Strict Mode safety so mount/unmount test never leaks a prompt
    const timer = setTimeout(() => void startCamera(), 0);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopCameraTracks();
    };
    // Intentionally excludes cameraPhase so toggling between live/starting/error does not loop;
    // frozen is handled via the separate boolean below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraAttempt, cameraPhase === 'frozen', stopCameraTracks]);

  // Generate QR code lazily only if user clicks "Open on phone" in the fallback card
  useEffect(() => {
    if (!showQrInFallback || fallbackQr) return;
    let active = true;
    void import('qrcode')
      .then((QRCode) =>
        QRCode.toDataURL(window.location.origin + window.location.pathname, {
          errorCorrectionLevel: 'M',
          margin: 4,
          width: 400,
        }),
      )
      .then((url) => {
        if (active) setFallbackQr(url);
      })
      .catch((err: unknown) => console.error('[room-studio] QR code error', err));
    return () => {
      active = false;
    };
  }, [showQrInFallback, fallbackQr]);

  // Close the ⋮ menu on outside tap or Escape; support arrow-key navigation inside the menu
  useEffect(() => {
    if (!menuOpen) return;
    const firstItem = menuPanelRef.current?.querySelector<HTMLElement>('[role="menuitem"]');
    firstItem?.focus({ preventScroll: true });

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!menuPanelRef.current?.contains(target) && !menuTriggerRef.current?.contains(target)) {
        setMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setMenuOpen(false);
        menuTriggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
    };
  }, [menuOpen]);

  // Direct touch & pointer gesture controller (1-finger drag + 2-finger pinch with jump protection)
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchAnchorRef = useRef<PinchAnchor | null>(null);
  const lastSingleRef = useRef<{ x: number; y: number } | null>(null);

  const clearGestures = useCallback(() => {
    pointersRef.current.clear();
    pinchAnchorRef.current = null;
    lastSingleRef.current = null;
  }, []);

  useEffect(() => {
    window.addEventListener('blur', clearGestures);
    return () => window.removeEventListener('blur', clearGestures);
  }, [clearGestures]);

  const snapshotPinch = () => {
    const pts = Array.from(pointersRef.current.values());
    if (pts.length < 2) {
      pinchAnchorRef.current = null;
      return;
    }
    const [a, b] = pts;
    const dist = Math.hypot(b.x - a.x, b.y - a.y);
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    const cur = transformRef.current;
    pinchAnchorRef.current = {
      startDistance: Math.max(12, dist),
      startScale: cur.scale,
      startMidX: midX,
      startMidY: midY,
      startX: cur.x,
      startY: cur.y,
    };
  };

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (menuOpen) setMenuOpen(false);
    if (locked || hideFurniture || capturedPhoto) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    e.currentTarget.setPointerCapture(e.pointerId);
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (pointersRef.current.size === 1) {
      lastSingleRef.current = { x: e.clientX, y: e.clientY };
      pinchAnchorRef.current = null;
    } else if (pointersRef.current.size === 2) {
      // Jump protection: snapshot pinch distance & midpoint on 2nd finger down
      lastSingleRef.current = null;
      snapshotPinch();
    }
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!pointersRef.current.has(e.pointerId)) return;
    if (locked || hideFurniture) return;

    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = stageContainerRef.current?.getBoundingClientRect();
    const vw = rect?.width || window.innerWidth;
    const vh = rect?.height || window.innerHeight;

    if (pointersRef.current.size === 1 && lastSingleRef.current) {
      const dx = e.clientX - lastSingleRef.current.x;
      const dy = e.clientY - lastSingleRef.current.y;
      lastSingleRef.current = { x: e.clientX, y: e.clientY };
      setTransform((prev) => applyScreenDrag(prev, dx, dy, vw, vh));
    } else if (pointersRef.current.size >= 2) {
      if (!pinchAnchorRef.current) snapshotPinch();
      const anchor = pinchAnchorRef.current;
      const pts = Array.from(pointersRef.current.values());
      if (anchor && pts.length >= 2) {
        const [a, b] = pts;
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        setTransform((prev) => applyPinchAnchor(anchor, dist, midX, midY, vw, vh, prev));
      }
    }
  };

  const handleStagePointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size === 1) {
      // Jump protection: re-anchor remaining single finger so ending a pinch never teleports
      const [remaining] = Array.from(pointersRef.current.values());
      lastSingleRef.current = { x: remaining.x, y: remaining.y };
      pinchAnchorRef.current = null;
    } else if (pointersRef.current.size === 0) {
      lastSingleRef.current = null;
      pinchAnchorRef.current = null;
    } else {
      snapshotPinch();
    }
  };

  const handleStageWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (locked || hideFurniture || capturedPhoto) return;
    const delta = e.deltaY < 0 ? 0.06 : -0.06;
    setTransform((prev) => ({ ...prev, scale: clampScale(prev.scale + delta) }));
  };

  // Menu actions
  const enterPhotoMode = () => {
    setMenuOpen(false);
    setEditOpen(false);
    setCompareOpen(false);
    setHoldingCompare(false);
    setToggledHidden(false);
    setCaptureError(null);
    setPhotoMode(true);
  };

  const toggleFreezeRoom = () => {
    setMenuOpen(false);
    if (cameraPhase === 'frozen') {
      frozenCanvasRef.current = null;
      setFrozenUrl(null);
      setCameraPhase('starting');
      setCameraAttempt((n) => n + 1);
      return;
    }
    const video = videoRef.current;
    const rect = stageContainerRef.current?.getBoundingClientRect();
    if (!video || !rect) return;
    const frozen = freezeVideoFrame(video, rect.width, rect.height);
    if (!frozen) return;
    frozenCanvasRef.current = frozen;
    setFrozenUrl(frozen.toDataURL('image/jpeg', 0.92));
    setCameraPhase('frozen');
  };

  const toggleLock = () => {
    setMenuOpen(false);
    clearGestures();
    setLocked((v) => !v);
  };

  const toggleCompare = () => {
    setMenuOpen(false);
    setEditOpen(false);
    setPhotoMode(false);
    setCompareOpen((v) => {
      if (v) {
        setHoldingCompare(false);
        setToggledHidden(false);
      }
      return !v;
    });
  };

  const resetPlacement = () => {
    setMenuOpen(false);
    setLocked(false);
    setToggledHidden(false);
    setHoldingCompare(false);
    setTransform(createDefaultRoomTransform());
  };

  const handleShutter = async () => {
    if (capturing) return;
    setCapturing(true);
    setCaptureError(null);

    // Tactile feedback + crisp shutter flash
    try {
      navigator.vibrate?.(20);
    } catch {
      /* vibration unavailable */
    }
    setShutterFlash(true);
    setTimeout(() => setShutterFlash(false), 180);

    try {
      const rect = stageContainerRef.current?.getBoundingClientRect();
      const vw = rect?.width || window.innerWidth;
      const vh = rect?.height || window.innerHeight;
      const backdrop =
        cameraPhase === 'frozen' && frozenCanvasRef.current
          ? ({ kind: 'frozen', canvas: frozenCanvasRef.current } as const)
          : videoRef.current && videoRef.current.videoWidth > 0
            ? ({ kind: 'video', video: videoRef.current } as const)
            : ({ kind: 'none' } as const);

      const result = await captureRoomPhoto({
        backdrop,
        renderWebGLFrame: () => threeRef.current?.renderNow() ?? null,
        viewportWidth: vw,
        viewportHeight: vh,
        style: photoStyle,
        product,
        hideFurniture,
      });

      setCapturedPhoto((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return result;
      });
    } catch (err) {
      console.error('[room-studio] photo capture failed', err);
      setCaptureError('Could not capture photo. Please try again.');
    } finally {
      setCapturing(false);
    }
  };

  const handleCloseStudio = () => {
    stopCameraTracks();
    onClose();
  };

  const handleBack360 = () => {
    stopCameraTracks();
    onBackTo360();
  };

  const handleSwitchFloorAr = () => {
    stopCameraTracks();
    onSwitchToFloorAr();
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menuPanelRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
    if (!items.length) return;
    const idx = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      items[(idx + 1) % items.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      items[(idx - 1 + items.length) % items.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      items[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      items[items.length - 1]?.focus();
    }
  };

  const menuItemClass =
    'press-sm flex min-h-11 w-full items-center gap-3 rounded-field px-3 text-left text-[14px] font-medium text-on-scrim transition-colors hover:bg-on-scrim/14 focus-visible:bg-on-scrim/16 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-on-scrim [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-on-scrim/85';

  const isFrozen = cameraPhase === 'frozen';

  return (
    <div
      ref={stageContainerRef}
      data-live-camera={cameraPhase === 'live' ? '' : undefined}
      onContextMenu={(e) => e.preventDefault()}
      className="relative flex h-dvh w-screen overflow-hidden bg-scrim text-on-scrim select-none"
    >
      {/* Layer 1: Live rear camera feed (stays mounted so WebKit keeps its attributes before srcObject attaches) */}
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        aria-label="Live room camera"
        className={cn(
          'pointer-events-none absolute inset-0 size-full object-cover',
          (cameraPhase === 'error' || isFrozen) && 'hidden',
        )}
      />

      {/* Frozen still backdrop when Freeze Room is active */}
      {isFrozen && frozenUrl ? (
        <img
          src={frozenUrl}
          alt="Frozen room backdrop"
          draggable={false}
          className="pointer-events-none absolute inset-0 size-full object-cover"
        />
      ) : null}

      {/* Layer 2: Interactive 3D transparent WebGL canvas */}
      <div
        onPointerDown={handleStagePointerDown}
        onPointerMove={handleStagePointerMove}
        onPointerUp={handleStagePointerEnd}
        onPointerCancel={handleStagePointerEnd}
        onLostPointerCapture={handleStagePointerEnd}
        onWheel={handleStageWheel}
        className={cn(
          'absolute inset-0 z-10 touch-none',
          cameraPhase === 'error' && 'pointer-events-none opacity-0',
        )}
      >
        <RoomThreeStage
          ref={threeRef}
          src={src}
          alt={`3D furniture ${product.name} placed in room`}
          transform={transform}
          hidden={hideFurniture}
          onStatusChange={(st, prog) => {
            setModelStatus(st);
            if (typeof prog === 'number') setModelProgress(prog);
          }}
        />
      </div>

      {/* Anti-leak watermark + non-colliding bottom-left RefTag on marked priced views only */}
      {overlay ? <div className="pointer-events-none absolute inset-0 z-[15]">{overlay}</div> : null}
      {product.refCode && !editOpen && !photoMode && !capturedPhoto ? (
        <RefTag
          code={product.refCode}
          tone="scrim"
          className="pointer-events-none absolute bottom-[max(1rem,env(safe-area-inset-bottom))] left-4 z-[20]"
        />
      ) : null}

      {/* Shutter flash visual cue */}
      {shutterFlash ? (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 z-40 bg-on-scrim/75 transition-opacity duration-150 motion-reduce:bg-on-scrim/25"
        />
      ) : null}

      {/* Camera starting state */}
      {cameraPhase === 'starting' ? (
        <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2.5 bg-scrim/60 text-sm text-on-scrim/90">
          <span role="status" className="glass-scrim inline-flex items-center gap-2 rounded-full px-4 py-2.5">
            <Loader2 className="size-4 animate-spin" aria-hidden />
            Opening room camera…
          </span>
        </div>
      ) : null}

      {/* Autoplay tap fallback (iOS Low Power Mode) */}
      {needsPlayTap && cameraPhase === 'live' ? (
        <div className="absolute inset-0 z-30 grid place-items-center bg-scrim/40">
          <button
            type="button"
            onClick={() => void videoRef.current?.play().then(() => setNeedsPlayTap(false))}
            className="glass-scrim press-sm inline-flex h-12 items-center gap-2 rounded-full px-5 text-sm font-semibold text-on-scrim"
          >
            <Play className="size-4" aria-hidden />
            Start camera
          </button>
        </div>
      ) : null}

      {/* 3D model loading progress pill (non-blocking, sits calmly near bottom) */}
      {cameraPhase !== 'error' && modelStatus === 'loading' ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-24 z-20 flex justify-center px-4">
          <div className="glass-scrim flex w-56 flex-col gap-2 rounded-card px-4 py-3 text-on-scrim">
            <p role="status" className="text-center text-[13px] leading-none font-medium text-on-scrim/90">
              Placing furniture…
            </p>
            <div
              role="progressbar"
              aria-label="3D model loading"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(modelProgress * 100)}
              className="h-0.5 overflow-hidden rounded-full bg-on-scrim/25"
            >
              <div
                className="h-full origin-left bg-on-scrim transition-transform duration-300 motion-reduce:transition-none"
                style={{ transform: `scaleX(${Math.max(0.08, modelProgress)})` }}
              />
            </div>
          </div>
        </div>
      ) : null}

      {/* Camera error / Desktop no-camera graceful fallback card */}
      {cameraPhase === 'error' ? (
        <div
          role="alert"
          className="absolute inset-0 z-[25] flex items-center justify-center bg-scrim p-5"
        >
          <div className="flex w-full max-w-sm flex-col items-center gap-4 rounded-gallery border border-on-scrim/14 bg-scrim p-6 text-center text-on-scrim shadow-modal">
            <div className="flex size-12 items-center justify-center rounded-full bg-on-scrim/10 text-on-scrim/80">
              <CameraOff className="size-6" aria-hidden />
            </div>
            <div className="flex flex-col gap-1">
              <h2 className="text-[18px] font-semibold tracking-[-0.01em] text-on-scrim">
                {CAMERA_ERRORS[cameraError].title}
              </h2>
              <p className="text-[14px] leading-relaxed text-pretty text-on-scrim/75">
                {CAMERA_ERRORS[cameraError].body}
              </p>
            </div>

            {showQrInFallback ? (
              <div className="flex flex-col items-center gap-2 rounded-panel border border-on-scrim/14 bg-on-scrim/8 p-4">
                <div className="flex size-40 items-center justify-center overflow-hidden rounded-field bg-surface">
                  {fallbackQr ? (
                    <img src={fallbackQr} alt="QR code for this product" className="size-full" />
                  ) : (
                    <ScanQrCode className="size-7 text-muted" aria-hidden />
                  )}
                </div>
                <p className="text-[12px] text-on-scrim/75">Scan with a signed-in phone to place in your room.</p>
              </div>
            ) : null}

            <div className="flex w-full flex-col gap-2">
              {CAMERA_ERRORS[cameraError].retryable ? (
                <button
                  type="button"
                  onClick={() => setCameraAttempt((n) => n + 1)}
                  className="press-sm inline-flex h-11 w-full items-center justify-center gap-2 rounded-full bg-on-scrim px-4 text-sm font-semibold text-scrim"
                >
                  <RefreshCw className="size-4" aria-hidden />
                  Retry camera
                </button>
              ) : null}
              <button
                type="button"
                onClick={handleBack360}
                className="glass-scrim press-sm inline-flex h-11 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold text-on-scrim"
              >
                <Rotate3d className="size-4" aria-hidden />
                Back to 360° studio
              </button>
              {!showQrInFallback ? (
                <button
                  type="button"
                  onClick={() => setShowQrInFallback(true)}
                  className="press-sm inline-flex h-11 w-full items-center justify-center gap-2 rounded-full border border-on-scrim/18 px-4 text-sm font-medium text-on-scrim/85 hover:bg-on-scrim/10"
                >
                  <ScanQrCode className="size-4" aria-hidden />
                  Open on phone
                </button>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}

      {/* Layer 3: Top Bar HUD */}
      {!capturedPhoto ? (
        <header className="pointer-events-none absolute inset-x-0 top-0 z-30 flex items-center justify-between gap-3 px-4 pt-[max(0.875rem,env(safe-area-inset-top))]">
          {photoMode ? (
            <>
              {/* Photo Capture Mode Top Bar */}
              <button
                type="button"
                onClick={() => {
                  setPhotoMode(false);
                  setCaptureError(null);
                }}
                className="glass-scrim press-sm pointer-events-auto inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[13px] font-semibold text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
              >
                <X className="size-4" aria-hidden />
                Done
              </button>

              <div
                role="group"
                aria-label="Photo style"
                className="glass-scrim pointer-events-auto flex items-center gap-0.5 rounded-full p-1"
              >
                {(
                  [
                    { id: 'clean', label: 'Clean photo' },
                    { id: 'card', label: 'Showroom card' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={photoStyle === opt.id}
                    onClick={() => setPhotoStyle(opt.id)}
                    className={cn(
                      'hit-44 press-sm rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-on-scrim',
                      photoStyle === opt.id ? 'bg-on-scrim text-scrim' : 'text-on-scrim/85 hover:text-on-scrim',
                    )}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              {/* Standard Room Studio Top Bar: Top-Left Close + Mode Switcher Pill */}
              <div className="pointer-events-auto flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={handleCloseStudio}
                  aria-label="Close room view"
                  className="glass-scrim press-sm flex size-11 shrink-0 items-center justify-center rounded-full text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim"
                >
                  <X className="size-5" aria-hidden />
                </button>

                <div
                  role="group"
                  aria-label="Room view mode"
                  className="glass-scrim flex min-w-0 items-center gap-0.5 rounded-full p-1"
                >
                  <button
                    type="button"
                    aria-pressed="true"
                    className="hit-44 rounded-full bg-on-scrim px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap text-scrim"
                  >
                    Room Studio
                  </button>
                  {canFloorAr ? (
                    <button
                      type="button"
                      aria-pressed="false"
                      onClick={handleSwitchFloorAr}
                      className="hit-44 press-sm rounded-full px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap text-on-scrim/85 transition-colors hover:text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-on-scrim"
                    >
                      1:1 Floor AR
                    </button>
                  ) : (
                    <button
                      type="button"
                      aria-pressed="false"
                      onClick={handleBack360}
                      className="hit-44 press-sm rounded-full px-3 py-1.5 text-[12px] font-semibold whitespace-nowrap text-on-scrim/85 transition-colors hover:text-on-scrim focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-on-scrim"
                    >
                      360°
                    </button>
                  )}
                </div>
              </div>

              {/* Top-Right: Dedicated Well-Spaced ⋮ Menu Button */}
              <div className="pointer-events-auto relative shrink-0">
                <button
                  ref={menuTriggerRef}
                  type="button"
                  aria-label="Room studio menu"
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  aria-controls={menuOpen ? menuId : undefined}
                  onClick={() => setMenuOpen((v) => !v)}
                  className={cn(
                    'press-sm flex size-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim',
                    menuOpen ? 'bg-on-scrim text-scrim' : 'glass-scrim text-on-scrim',
                  )}
                >
                  <MoreVertical className="size-5" aria-hidden />
                </button>

                {/* Top-Right Frosted-Glass Action Menu */}
                {menuOpen ? (
                  <div
                    ref={menuPanelRef}
                    id={menuId}
                    role="menu"
                    aria-label="Room studio options"
                    onKeyDown={handleMenuKeyDown}
                    className="fade-in absolute top-[calc(100%+0.5rem)] right-0 z-40 w-64 max-w-[calc(100vw-2rem)] rounded-panel border border-on-scrim/16 bg-scrim/90 p-2 text-on-scrim shadow-[0_18px_44px_-12px_color-mix(in_srgb,var(--scrim)_75%,transparent)] backdrop-blur-xl"
                  >
                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      disabled={cameraPhase === 'error'}
                      onClick={enterPhotoMode}
                      className={cn(menuItemClass, cameraPhase === 'error' && 'opacity-45')}
                    >
                      <Camera aria-hidden />
                      <span>Take a photo</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      disabled={cameraPhase === 'error'}
                      onClick={() => {
                        setMenuOpen(false);
                        setCompareOpen(false);
                        setPhotoMode(false);
                        setEditOpen(true);
                      }}
                      className={cn(menuItemClass, cameraPhase === 'error' && 'opacity-45')}
                    >
                      <SlidersHorizontal aria-hidden />
                      <span>Edit furniture</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      disabled={cameraPhase === 'error' || cameraPhase === 'starting'}
                      onClick={toggleFreezeRoom}
                      className={cn(menuItemClass, (cameraPhase === 'error' || cameraPhase === 'starting') && 'opacity-45')}
                    >
                      {isFrozen ? <Video aria-hidden /> : <Snowflake aria-hidden />}
                      <span>{isFrozen ? 'Resume live camera' : 'Freeze room'}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      onClick={toggleLock}
                      className={menuItemClass}
                    >
                      {locked ? <Unlock aria-hidden /> : <Lock aria-hidden />}
                      <span>{locked ? 'Unlock position' : 'Lock position'}</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      disabled={cameraPhase === 'error'}
                      onClick={toggleCompare}
                      className={cn(menuItemClass, cameraPhase === 'error' && 'opacity-45')}
                    >
                      {compareOpen ? <Eye aria-hidden /> : <EyeOff aria-hidden />}
                      <span>Before / After</span>
                    </button>

                    <div role="separator" className="my-1.5 h-px bg-on-scrim/12" />

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      onClick={resetPlacement}
                      className={menuItemClass}
                    >
                      <RotateCcw aria-hidden />
                      <span>Reset placement</span>
                    </button>

                    {canFloorAr ? (
                      <button
                        type="button"
                        role="menuitem"
                        tabIndex={-1}
                        onClick={handleSwitchFloorAr}
                        className={menuItemClass}
                      >
                        <Box aria-hidden />
                        <span>Switch to 1:1 Floor AR</span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      role="menuitem"
                      tabIndex={-1}
                      onClick={handleBack360}
                      className={menuItemClass}
                    >
                      <Rotate3d aria-hidden />
                      <span>Back to 360° view</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </header>
      ) : null}

      {/* Quiet state badges below top bar (Lock / Frozen) — only rendered when actually active */}
      {!photoMode && !capturedPhoto && (locked || isFrozen) ? (
        <div className="pointer-events-none absolute top-[calc(max(0.875rem,env(safe-area-inset-top))+3.35rem)] right-4 z-[25] flex flex-wrap justify-end gap-2">
          {isFrozen ? (
            <button
              type="button"
              onClick={toggleFreezeRoom}
              className="glass-scrim press-sm pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-on-scrim hit-44"
            >
              <Snowflake className="size-3.5" aria-hidden />
              Room frozen · Resume
            </button>
          ) : null}
          {locked ? (
            <button
              type="button"
              onClick={toggleLock}
              className="glass-scrim press-sm pointer-events-auto inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[12px] font-semibold text-on-scrim hit-44"
            >
              <Lock className="size-3.5" aria-hidden />
              Locked
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Before / After Compare Bar */}
      {compareOpen && !photoMode && !editOpen && !capturedPhoto ? (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="fade-in pointer-events-auto absolute inset-x-0 bottom-[max(1.25rem,env(safe-area-inset-bottom))] z-30 flex justify-center px-4"
        >
          <div className="glass-scrim flex items-center gap-2 rounded-full p-1.5 text-on-scrim">
            <button
              type="button"
              onPointerDown={() => {
                compareDownAtRef.current = performance.now();
                suppressCompareClickRef.current = false;
                setHoldingCompare(true);
              }}
              onPointerUp={() => {
                if (performance.now() - compareDownAtRef.current >= 240) {
                  suppressCompareClickRef.current = true;
                }
                setHoldingCompare(false);
              }}
              onPointerLeave={() => setHoldingCompare(false)}
              onPointerCancel={() => setHoldingCompare(false)}
              onClick={() => {
                if (suppressCompareClickRef.current) {
                  suppressCompareClickRef.current = false;
                  return;
                }
                setToggledHidden((v) => !v);
              }}
              aria-pressed={hideFurniture}
              className={cn(
                'press-sm inline-flex h-11 items-center gap-2 rounded-full px-4 text-[13px] font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-on-scrim',
                hideFurniture ? 'bg-on-scrim text-scrim' : 'bg-on-scrim/14 text-on-scrim hover:bg-on-scrim/22',
              )}
            >
              {hideFurniture ? <Eye className="size-4" aria-hidden /> : <EyeOff className="size-4" aria-hidden />}
              {hideFurniture ? 'Show furniture' : 'Hold or tap to hide'}
            </button>
            <button
              type="button"
              aria-label="Close before and after comparison"
              onClick={() => {
                setCompareOpen(false);
                setHoldingCompare(false);
                setToggledHidden(false);
              }}
              className="press-sm flex size-11 items-center justify-center rounded-full text-on-scrim/85 hover:bg-on-scrim/15"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
        </div>
      ) : null}

      {/* Photo Capture Mode: Centered Tactile Camera Shutter Button */}
      {photoMode && !capturedPhoto && cameraPhase !== 'error' ? (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="fade-in pointer-events-none absolute inset-x-0 bottom-[max(1.5rem,env(safe-area-inset-bottom))] z-30 flex flex-col items-center gap-3 px-4"
        >
          {captureError ? (
            <p role="alert" className="glass-scrim pointer-events-auto rounded-full px-3.5 py-1.5 text-[13px] font-medium text-on-scrim">
              {captureError}
            </p>
          ) : null}
          <button
            type="button"
            disabled={capturing}
            aria-label="Take photo"
            onClick={() => void handleShutter()}
            className="pointer-events-auto flex size-[74px] items-center justify-center rounded-full border-[3px] border-on-scrim bg-scrim/30 p-1 shadow-modal transition-transform active:scale-95 disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-on-scrim"
          >
            <span className="flex size-full items-center justify-center rounded-full bg-on-scrim transition-transform active:scale-[0.92]">
              {capturing ? <Loader2 className="size-6 animate-spin text-scrim" aria-hidden /> : null}
            </span>
          </button>
        </div>
      ) : null}

      {/* Compact Translucent Bottom Edit Drawer */}
      {editOpen && !photoMode && !capturedPhoto && cameraPhase !== 'error' ? (
        <RoomEditDrawer
          transform={transform}
          onChange={setTransform}
          onClose={() => setEditOpen(false)}
        />
      ) : null}

      {/* Photo Preview Sheet */}
      {capturedPhoto ? (
        <RoomPhotoPreview
          photo={capturedPhoto}
          productName={product.name}
          onRetake={() => {
            setCapturedPhoto((prev) => {
              if (prev?.url) URL.revokeObjectURL(prev.url);
              return null;
            });
            setPhotoMode(true);
          }}
          onDone={() => {
            setCapturedPhoto((prev) => {
              if (prev?.url) URL.revokeObjectURL(prev.url);
              return null;
            });
            setPhotoMode(false);
          }}
        />
      ) : null}
    </div>
  );
}
