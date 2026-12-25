'use client';

import { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
import type { ModelViewerElement } from '@google/model-viewer';
import { ProductPhoto } from '@/components/product-photo';
import { Button } from '@/components/ui/button';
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
  /** True when this device can place the model in the room with native AR. */
  canPlace: () => boolean;
  /** Must be called straight from a tap: mobile browsers refuse to leave the browser otherwise. */
  place: () => Promise<void>;
};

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
  onCanPlaceChange,
  onPlaceFailed,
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
  /** Reports whether native AR (Scene Viewer / Quick Look / WebXR) is available on this device. */
  onCanPlaceChange?: (canPlace: boolean) => void;
  /** The phone said it could open the room view and then could not. */
  onPlaceFailed?: () => void;
  className?: string;
  /** Panels or notices drawn over the stage. */
  children?: React.ReactNode;
  ref?: React.Ref<ModelStageHandle>;
}) {
  const el = useRef<ModelViewerElement | null>(null);
  const [libraryReady, setLibraryReady] = useState(false);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [progress, setProgress] = useState(0);
  const [attempt, setAttempt] = useState(0);
  const events = useRef({ onSpinStop, onReady, onCanPlaceChange, onPlaceFailed });
  useEffect(() => {
    events.current = { onSpinStop, onReady, onCanPlaceChange, onPlaceFailed };
  });

  useEffect(() => {
    let live = true;
    setState('loading');
    setProgress(0);
    loadLibrary().then(
      () => live && setLibraryReady(true),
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
    const reportAr = () => {
      if (!controller.signal.aborted) events.current.onCanPlaceChange?.(Boolean(node.canActivateAR));
    };
    const on = (name: string, run: (detail: Record<string, unknown>) => void) =>
      node.addEventListener(name, (e) => run(((e as CustomEvent).detail ?? {}) as Record<string, unknown>), { signal: controller.signal });
    on('progress', (d) => setProgress(Number(d.totalProgress) || 0));
    on('load', () => {
      setState('ready');
      const { x, y, z } = node.getDimensions();
      events.current.onReady?.({ width: x, height: y, depth: z });
      reportAr();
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
      reportAr();
      if (d.status === 'failed') events.current.onPlaceFailed?.();
    });
    // AR mode selection inside <model-viewer> is async (userAgentData / WebXR check); re-check once settled.
    const settleTimer = window.setTimeout(reportAr, 250);
    return () => {
      window.clearTimeout(settleTimer);
      controller.abort();
      el.current = null;
    };
  }, []);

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
    place: async () => {
      await el.current?.activateAR();
    },
  }));

  const waiting = state !== 'ready';
  const resolvedIosSrc = cleanIosSrc(iosSrc);

  return (
    <div
      className={cn('relative isolate overflow-hidden bg-[radial-gradient(ellipse_at_50%_38%,var(--surface),var(--paper)_78%)]', className)}
      onPointerDown={onSpinStop}
      onContextMenu={(e) => e.preventDefault()}
    >
      {libraryReady && state !== 'failed' ? (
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
          ar-modes="scene-viewer quick-look webxr"
          ar-scale="auto"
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
          className="absolute inset-0 size-full bg-transparent"
        >
          {/* Ours replace these: the library's own room button and its loading bar. */}
          <span slot="ar-button" hidden />
          <span slot="progress-bar" hidden />
        </model-viewer>
      ) : null}

      <div
        aria-hidden={!waiting}
        className={cn(
          'absolute inset-0 z-10 transition-opacity duration-500 ease-[var(--ease-arch)]',
          waiting ? 'opacity-100' : 'pointer-events-none invisible opacity-0 [transition:opacity_500ms_var(--ease-arch),visibility_0s_500ms]',
        )}
      >
        {poster ? <ProductPhoto src={poster} alt="" loading="eager" draggable={false} className={state === 'failed' ? 'opacity-40' : undefined} /> : null}
      </div>
      {children}
      {state === 'loading' ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-8 z-30 flex justify-center px-4">
          <div className="glass flex w-56 flex-col gap-2 rounded-card px-4 py-3 shadow-sheen">
            <p role="status" className="text-center text-[13px] leading-none font-medium text-ink-2">
              Loading 3D model…
            </p>
            <div
              role="progressbar"
              aria-label="3D model"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round(progress * 100)}
              className="h-0.5 overflow-hidden rounded-full bg-line-strong"
            >
              <div className="h-full origin-left bg-primary transition-transform duration-300 motion-reduce:transition-none" style={{ transform: `scaleX(${Math.max(0.04, progress)})` }} />
            </div>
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
