'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ModelViewerElement } from '@google/model-viewer';
import { X } from 'lucide-react';
import { ProductPhoto } from '@/components/product-photo';
import { Button } from '@/components/ui/button';
import { appOpened, arModes, arProblemFor, arRoute, isInAppBrowser, type ArProblem } from '@/lib/ar-launch';
import type { ModelSize } from '@/lib/model-file';
import type { ModelPlacement } from '@/lib/product-extras-shared';
import { cn } from '@/lib/utils';

/*
 * The 3D stage (064), shared by the full-screen viewer and the preview on the edit screens.
 * The library (about 1 MB with three.js) is bundled from npm and fetched only when a stage is on screen; the model itself
 * is fetched only by the element rendered then.
 */

let library: Promise<unknown> | null = null;

function loadLibrary(): Promise<unknown> {
  // Its optional decoders default to Google and jsDelivr addresses. Compressed models are refused at upload, so none is ever needed;
  // this makes sure a stray file could only ask our own site.
  window.ModelViewerElement ??= { dracoDecoderLocation: '/none/', ktx2TranscoderLocation: '/none/', lottieLoaderLocation: '/none/' };
  library ??= import('@google/model-viewer').catch((err: unknown) => {
    library = null; // a dropped connection: Try again asks for the file again
    throw err;
  });
  return library;
}

/**
 * Can this browser show the room through its own camera view (WebXR)? Asked once per stage, before the element is drawn, so the way
 * in is settled long before a tap. The hit-test check is the library's own: it refuses WebXR without it.
 */
async function supportsWebXr(): Promise<boolean> {
  const { xr } = navigator as Navigator & { xr?: { isSessionSupported?: (mode: string) => Promise<boolean> } };
  const session = (window as { XRSession?: { prototype: object } }).XRSession;
  if (!xr?.isSessionSupported || !session || !('requestHitTestSource' in session.prototype)) return false;
  const answer = xr.isSessionSupported('immersive-ar').catch(() => false);
  return Promise.race([answer, new Promise<boolean>((resolve) => setTimeout(resolve, 3000, false))]);
}

/**
 * Chrome 156 on Android draws three.js projection layers behind the camera picture, so the furniture is there but never seen. Without
 * this method three.js uses the older layer, which every version shows. Headsets keep it.
 */
function avoidInvisibleLayers() {
  const binding = (window as { XRWebGLBinding?: { prototype: { createProjectionLayer?: unknown } } }).XRWebGLBinding;
  if (binding && /Android/i.test(navigator.userAgent) && !/OculusBrowser/.test(navigator.userAgent)) delete binding.prototype.createProjectionLayer;
}

/**
 * Scene Viewer is another app and never reports back, so the page watches itself: it should go to the background and stay there.
 * Calls `done` once, with false when the app did not open or closed at once.
 */
function watchOtherApp(done: (opened: boolean) => void): () => void {
  const controller = new AbortController();
  let hiddenAt: number | null = document.hidden ? Date.now() : null;
  const finish = (opened: boolean) => {
    clearTimeout(timer);
    if (controller.signal.aborted) return;
    controller.abort();
    done(opened);
  };
  const timer = setTimeout(() => hiddenAt === null && finish(false), 3000);
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) hiddenAt = Date.now();
      else finish(appOpened(hiddenAt === null ? null : Date.now() - hiddenAt));
    },
    { signal: controller.signal },
  );
  return () => {
    clearTimeout(timer);
    controller.abort();
  };
}

/** Ensures an iOS Quick Look URL never carries `#allowsContentScaling=0`, keeping pinch-resize enabled in tight rooms. */
function cleanIosSrc(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  return url
    .replace(/#allowsContentScaling=0$/i, '')
    .replace(/([#&])allowsContentScaling=0(&|$)/i, (_, pre: string, post: string) => (post === '&' ? pre : ''));
}

/** Three-quarter view from slightly above, the way a showroom piece is photographed. */
const HERO_THETA = -30;
const HERO_ORBIT = `${HERO_THETA}deg 76deg 105%`;

export type ModelStageHandle = {
  /** Glides back to the opening view. */
  reset: () => void;
  /** True when this device can place the model in the room. */
  canPlace: () => boolean;
  /** Must be called straight from a tap: mobile browsers refuse to open the camera otherwise. How it went arrives in `onArChange`. */
  place: () => void;
};

/** `opening`: tapped, camera not up yet. `live`: the room is on screen. */
export type ArPhase = 'idle' | 'opening' | 'live';

export function ModelStage({
  src,
  iosSrc = null,
  placement,
  alt,
  poster = null,
  touchAction = 'pan-y',
  spinning,
  onSpinStop,
  onReady,
  onArChange,
  className,
  children,
  ref,
}: {
  src: string;
  iosSrc?: string | null;
  placement: ModelPlacement;
  alt: string;
  poster?: string | null;
  /** 'pan-y' leaves vertical page scroll gestures smooth while allowing full 3D orbit; 'none' captures all touch axes. */
  touchAction?: 'none' | 'pan-y';
  spinning: boolean;
  /** The person took hold of the model. */
  onSpinStop: () => void;
  /** The model's size once it is on screen; null when it is lost or did not load. */
  onReady?: (size: ModelSize | null) => void;
  /** Where the room view is, with the reason when it did not open. */
  onArChange?: (phase: ArPhase, problem?: ArProblem) => void;
  className?: string;
  /** Panels or notices drawn over the stage. */
  children?: React.ReactNode;
  ref?: React.Ref<ModelStageHandle>;
}) {
  const el = useRef<ModelViewerElement | null>(null);
  /** null until the library and the WebXR answer are both here. */
  const [webxr, setWebxr] = useState<boolean | null>(null);
  const [ar, setAr] = useState<ArPhase>('idle');
  const stopWatching = useRef<(() => void) | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [progress, setProgress] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const events = useRef({ onSpinStop, onReady, onArChange });
  useEffect(() => {
    events.current = { onSpinStop, onReady, onArChange };
  });

  const reportAr = useCallback((phase: ArPhase, problem?: ArProblem) => {
    setAr(phase);
    events.current.onArChange?.(phase, problem);
  }, []);

  useEffect(() => {
    let live = true;
    setState('loading');
    setProgress(0);
    Promise.all([supportsWebXr(), loadLibrary()]).then(
      ([supported]) => {
        if (!live) return;
        avoidInvisibleLayers();
        setWebxr(supported);
      },
      (err) => {
        console.error('[3d] viewer did not load', err);
        if (live) setState('failed');
      },
    );
    return () => {
      live = false;
    };
  }, [src, attempt]);

  // A custom element's own events are not React events, so they are attached when the element is.
  const attach = useCallback((node: ModelViewerElement | null) => {
    el.current = node;
    if (!node) return;
    const controller = new AbortController();
    const on = (name: string, run: (detail: Record<string, unknown>) => void) =>
      node.addEventListener(name, (e) => run(((e as CustomEvent).detail ?? {}) as Record<string, unknown>), { signal: controller.signal });
    on('progress', (d) => setProgress(Number(d.totalProgress) || 0));
    on('load', () => {
      setState('ready');
      const { x, y, z } = node.getDimensions();
      events.current.onReady?.({ width: x, height: y, depth: z });
    });
    on('error', (d) => {
      console.error('[3d] model did not load', d.type);
      setState('failed');
      events.current.onReady?.(null);
    });
    on('camera-change', (d) => {
      if (d.source === 'user-interaction') events.current.onSpinStop();
    });
    on('ar-status', (d) => {
      if (d.status === 'session-started' || d.status === 'object-placed') reportAr('live');
      else if (d.status === 'failed') {
        // A refused session leaves the library looking at the floor. The same words set twice change nothing, hence the step between.
        node.cameraTarget = '0m 0m 0m';
        requestAnimationFrame(() => {
          node.cameraTarget = 'auto auto auto';
          node.jumpCameraToGoal();
        });
        reportAr('idle', webxr ? 'camera' : failure());
      }
      else reportAr('idle'); // not-presenting: back from the room
    });
    return () => {
      controller.abort();
      stopWatching.current?.();
      el.current = null;
    };
  }, [reportAr, webxr]);

  useImperativeHandle(ref, () => ({
    reset: () => {
      const viewer = el.current;
      if (!viewer?.loaded) return;
      // Auto-spin turns the piece, not the camera. Fold that turn into the camera first, so the way back is one short glide.
      const now = viewer.getCameraOrbit();
      const hero = (HERO_THETA * Math.PI) / 180;
      const turn = now.theta - viewer.turntableRotation - hero;
      const nearest = hero + Math.atan2(Math.sin(turn), Math.cos(turn));
      viewer.resetTurntableRotation(0);
      viewer.cameraOrbit = `${nearest}rad ${now.phi}rad ${now.radius}m`;
      viewer.jumpCameraToGoal();
      // The jump is applied just after this update; the glide starts on the next frame, or it would be swallowed by the jump.
      requestAnimationFrame(() => {
        viewer.cameraOrbit = HERO_ORBIT;
        viewer.cameraTarget = 'auto auto auto';
        viewer.fieldOfView = 'auto';
      });
    },
    canPlace: () => Boolean(el.current?.canActivateAR),
    place: () => {
      const viewer = el.current;
      if (!viewer) return;
      // An app's built-in browser may claim it can and then do nothing.
      if (!webxr && failure() === 'in-app') return reportAr('idle', 'in-app');
      // Once the camera was refused, the library keeps WebXR off until the page is reloaded.
      if (!viewer.canActivateAR) return reportAr('idle', webxr ? 'camera' : failure());
      // No await may come before this line: the browser opens the camera only inside the tap itself.
      const opened = viewer.activateAR();
      reportAr('opening');
      const route = arRoute(Boolean(webxr), navigator.userAgent);
      stopWatching.current?.();
      if (route === 'scene-viewer') stopWatching.current = watchOtherApp((ok) => reportAr('idle', ok ? undefined : failure()));
      opened.then(
        () => {
          // Quick Look says nothing either way; it slides over the page about a second after the link is followed.
          if (route !== 'quick-look') return;
          const settle = setTimeout(() => reportAr('idle'), 1500);
          stopWatching.current = () => clearTimeout(settle);
        },
        (err: unknown) => {
          console.error('[3d] room view did not open', err);
          stopWatching.current?.();
          reportAr('idle', webxr ? 'camera' : failure());
        },
      );
    },
  }));

  const waiting = state !== 'ready';
  const resolvedIosSrc = cleanIosSrc(iosSrc);
  // On an iPhone the piece leaves the stage while it is turned into an Apple file: the photo stands in for it.
  const covered = waiting || (ar === 'opening' && !webxr && !resolvedIosSrc);

  return (
    <div
      className={cn('relative isolate overflow-hidden bg-[radial-gradient(ellipse_at_50%_38%,var(--surface),var(--paper)_78%)]', className)}
      onPointerDown={onSpinStop}
      onContextMenu={(e) => e.preventDefault()}
    >
      {webxr !== null && state !== 'failed' ? (
        <model-viewer
          key={`${src}-${attempt}`}
          ref={attach}
          // The library remembers a failed address, so another try needs a different one. The part after # is never sent.
          src={attempt ? `${src}#${attempt}` : src}
          {...(resolvedIosSrc ? { 'ios-src': resolvedIosSrc } : {})}
          {...(poster ? { poster } : {})}
          alt={alt}
          loading="eager"
          ar
          ar-modes={arModes(webxr)}
          ar-scale="auto"
          // A photo-sized texture is plenty in a room, and a larger one can run an iPhone out of memory while it is converted.
          ar-usdz-max-texture-size="2048"
          ar-placement={placement}
          camera-controls
          camera-orbit={HERO_ORBIT}
          touch-action={touchAction}
          interaction-prompt="auto"
          interpolation-decay="110"
          auto-rotate={spinning && !waiting}
          auto-rotate-delay="1200"
          rotation-per-second="14deg"
          environment-image="neutral"
          shadow-intensity="0.85"
          shadow-softness="0.8"
          tone-mapping="neutral"
          className="group/ar absolute inset-0 size-full bg-transparent"
        >
          {/* Ours replace these: the library's own room button and its loading bar. */}
          <span slot="ar-button" hidden />
          <span slot="progress-bar" hidden />
          {/* Drawn over the camera while WebXR is on; the library shows this slot only then, and ends the session on a tap. */}
          <button
            type="button"
            slot="exit-webxr-ar-button"
            aria-label="Close room view"
            className="glass-scrim press-sm absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-3 flex size-12 items-center justify-center rounded-full text-on-scrim"
          >
            <X className="size-5" aria-hidden />
          </button>
          <RoomHint wall={placement === 'wall'} />
        </model-viewer>
      ) : null}

      <div
        aria-hidden={!covered}
        className={cn(
          'absolute inset-0 z-10 transition-opacity duration-500 ease-[var(--ease-arch)]',
          covered ? 'opacity-100' : 'pointer-events-none invisible opacity-0 [transition:opacity_500ms_var(--ease-arch),visibility_0s_500ms]',
        )}
      >
        {poster ? <ProductPhoto src={poster} alt="" loading="eager" draggable={false} className={state === 'failed' ? 'opacity-40' : undefined} /> : null}
      </div>
      {children}
      {state === 'loading' ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-30">
          <p role="status" className="sr-only">
            Loading 3D model…
          </p>
          <div
            role="progressbar"
            aria-label="3D model"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progress * 100)}
            className="h-0.5 bg-line"
          >
            <div className="h-full origin-left bg-primary transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
          </div>
        </div>
      ) : null}
      {state === 'failed' ? (
        <div role="alert" className="absolute inset-0 z-30 flex items-center justify-center p-6">
          <div className="flex max-w-xs flex-col items-center gap-3 rounded-panel border border-line bg-surface p-5 text-center shadow-float">
            <p className="text-[15px] font-medium text-pretty text-ink">Unable to load the 3D model. Check your connection and try again.</p>
            <Button variant="outline" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** One line over the camera: how to find the floor, then how to handle the piece. It leaves by itself, so it is not in a photo of the room. */
function RoomHint({ wall }: { wall: boolean }) {
  const line = 'glass-scrim pointer-events-none absolute inset-x-0 bottom-[calc(1.5rem+env(safe-area-inset-bottom))] mx-auto hidden w-fit max-w-[calc(100%-2rem)] rounded-full px-4 py-2.5 text-center text-sm font-medium text-balance text-on-scrim';
  return (
    <>
      <p className={cn(line, 'group-[[ar-status=session-started]]/ar:block')}>Move phone slowly over the {wall ? 'wall' : 'floor'} · Pinch to adjust</p>
      <p className={cn(line, 'animate-[fade-in_300ms_5s_reverse_both] group-[[ar-status=object-placed]]/ar:block')}>Drag to move · Pinch to adjust</p>
    </>
  );
}

/** Why a browser without WebXR did not open the room. */
function failure(): ArProblem {
  const { standalone } = navigator as Navigator & { standalone?: boolean };
  return arProblemFor(navigator.userAgent, isInAppBrowser(navigator.userAgent, Boolean(standalone)));
}
