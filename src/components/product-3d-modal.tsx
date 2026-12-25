'use client';

import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';
import { Box, Camera, Lock, Rotate3d, RotateCcw, Unlock, X } from 'lucide-react';
import { FloatingDialog } from '@/components/floating-dialog';
import { ModelStage, type ModelStageHandle } from '@/components/product-3d-viewer';
import type { ShowcaseModel } from '@/components/product-3d-button';
import { Button } from '@/components/ui/button';
import { modelSizeLabel } from '@/lib/model-file';
import { cn } from '@/lib/utils';

/** Dynamically loaded only when entering Room Camera Studio (0 KB on initial product page load). */
const RoomCameraStudio = dynamic(
  () => import('@/components/ar/room-camera-studio').then((m) => m.RoomCameraStudio),
  { ssr: false },
);

/** A typed size longer than this would cover the piece: the model's own size is shown then. */
const SIZE_MAX = 36;

type ViewerMode = '360' | 'room' | 'floor-ar';

/**
 * Dual-mode 3D & Real-Time Room Studio modal:
 *  - `360`: Interactive 360° Studio Turntable (`ModelStage`).
 *  - `room`: Instant Room Camera Studio (default on tapping "View in your room" — 0-second tracking wait, zero drift).
 *  - `floor-ar`: Upgraded native 1:1 Floor AR (`@google/model-viewer` with flexible default scale + optional 1:1 Lock toggle).
 */
export default function Product3DModal({ model, name, onClose }: { model: ShowcaseModel; name: string; onClose: () => void }) {
  const stage = useRef<ModelStageHandle>(null);
  const roomDialogRef = useRef<HTMLDialogElement>(null);

  const [open, setOpen] = useState(true);
  const [mode, setMode] = useState<ViewerMode>('360');
  const [spinning, setSpinning] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [size, setSize] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [canFloorAr, setCanFloorAr] = useState(false);
  const [lockTrueScale, setLockTrueScale] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [floorError, setFloorError] = useState(false);

  // Unmount after the dialog's own exit, so it leaves whole.
  useEffect(() => {
    if (open) return;
    const t = setTimeout(onClose, 220);
    return () => clearTimeout(t);
  }, [open, onClose]);

  // Open/close native full-screen modal <dialog> for Room Camera Studio so it sits in the top layer with scroll lock.
  useEffect(() => {
    const dlg = roomDialogRef.current;
    if (!dlg) return;
    if (open && mode === 'room') {
      if (!dlg.open) dlg.showModal();
    } else if (dlg.open) {
      dlg.close();
    }
  }, [open, mode]);

  function openRoomStudio() {
    setFloorError(false);
    setMode('room');
  }

  function launchNativeFloorAr() {
    const viewer = stage.current;
    if (!viewer || !viewer.canPlace()) {
      setFloorError(true);
      return;
    }
    setFloorError(false);
    setPlacing(true);
    // Synchronous call straight from the tap gesture: mobile browsers require no await before activateAR().
    viewer
      .place()
      .catch((err: unknown) => {
        console.error('[3d] native Floor AR did not open', err);
        setFloorError(true);
      })
      .finally(() => setPlacing(false));
  }

  function resetView() {
    setSpinning(false);
    stage.current?.reset();
  }

  const typed = model.dimensions && model.dimensions.length <= SIZE_MAX ? model.dimensions : null;
  const sizeLabel = typed ?? size;

  if (mode === 'room' && open) {
    return (
      <dialog
        ref={roomDialogRef}
        aria-label={`View ${name} in your room`}
        onCancel={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          setOpen(false);
        }}
        className="modal-dialog fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none overflow-hidden border-0 bg-scrim p-0 text-on-scrim open:flex"
      >
        <RoomCameraStudio
          src={model.src}
          product={{
            name,
            code: model.productCode ?? null,
            dimensions: sizeLabel ?? model.dimensions ?? null,
            brandLabel: model.brandLabel ?? null,
            refCode: model.refCode ?? null,
          }}
          overlay={model.roomWatermark}
          canFloorAr={canFloorAr}
          onSwitchToFloorAr={() => {
            setFloorError(false);
            setReady(false);
            setMode('floor-ar');
          }}
          onBackTo360={() => {
            setFloorError(false);
            setReady(false);
            setMode('360');
          }}
          onClose={() => setOpen(false)}
        />
      </dialog>
    );
  }

  const isFloorMode = mode === 'floor-ar';

  return (
    <FloatingDialog
      open={open}
      onClose={() => setOpen(false)}
      title={name}
      note={
        isFloorMode
          ? 'Best for open halls and showrooms. Pinch to resize unless 1:1 Lock is enabled.'
          : model.manyColours
            ? 'Drag to turn it. The model shows one finish.'
            : 'Drag to turn it, pinch to zoom.'
      }
      size="xl"
      mobileFullScreen
      closeOnBackdrop={false}
      focusSelector={null}
      bodyClassName="gap-0 overflow-hidden p-0 sm:p-0"
      footer={
        isFloorMode ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              onClick={openRoomStudio}
              className="h-11 px-4"
            >
              <Camera aria-hidden />
              Room Studio
            </Button>
            <Button
              variant="outline"
              aria-pressed={lockTrueScale}
              onClick={() => setLockTrueScale((v) => !v)}
              className={cn('h-11 px-3.5', lockTrueScale && 'border-primary bg-tint text-ink')}
            >
              {lockTrueScale ? <Lock className="size-4" aria-hidden /> : <Unlock className="size-4" aria-hidden />}
              1:1 Lock
            </Button>
            <Button
              size="lg"
              disabled={!ready || placing}
              onClick={launchNativeFloorAr}
              className="ml-auto min-w-0 px-5 max-sm:flex-1"
            >
              <Box aria-hidden /> {placing ? 'Opening…' : 'Start 1:1 Floor AR'}
            </Button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={!ready}
              onClick={resetView}
              aria-label="Reset view"
              title="Reset view"
              className="max-sm:size-12 max-sm:px-0"
            >
              <RotateCcw aria-hidden /> <span className="max-sm:hidden">Reset view</span>
            </Button>
            <Button
              variant="outline"
              disabled={!ready}
              aria-pressed={spinning}
              aria-label="Auto-spin"
              title="Auto-spin"
              onClick={() => setSpinning((on) => !on)}
              className={cn('max-sm:size-12 max-sm:px-0', spinning && ready && 'border-primary bg-tint')}
            >
              <Rotate3d aria-hidden /> <span className="max-sm:hidden">Auto-spin</span>
            </Button>
            {canFloorAr ? (
              <Button
                variant="outline"
                disabled={!ready}
                onClick={() => {
                  setFloorError(false);
                  setMode('floor-ar');
                }}
                aria-label="1:1 Floor AR"
                title="1:1 Floor AR"
                className="max-sm:size-12 max-sm:px-0"
              >
                <Box aria-hidden /> <span className="max-sm:hidden">1:1 Floor AR</span>
              </Button>
            ) : null}
            <Button
              size="lg"
              onClick={openRoomStudio}
              className="ml-auto min-w-0 px-5 max-sm:flex-1"
            >
              <Camera aria-hidden /> View in your room
            </Button>
          </div>
        )
      }
    >
      <ModelStage
        ref={stage}
        src={model.src}
        iosSrc={model.iosSrc}
        placement={model.placement}
        arScale={lockTrueScale ? 'fixed' : 'auto'}
        poster={model.poster}
        alt={`3D model of ${name}`}
        spinning={spinning && !isFloorMode}
        onSpinStop={() => setSpinning(false)}
        onReady={(s) => {
          setReady(Boolean(s));
          setSize(s && modelSizeLabel(s));
        }}
        onCanPlaceChange={(ok) => setCanFloorAr(ok)}
        onPlaceFailed={() => setFloorError(true)}
        onUseRoomStudio={openRoomStudio}
        className="min-h-0 flex-1 border-t border-line sm:h-[min(60dvh,38rem)] sm:flex-none"
      >
        {model.overlay ? <div className="pointer-events-none absolute inset-0 z-20">{model.overlay}</div> : null}
        {ready && sizeLabel ? (
          <p className="glass fade-in pointer-events-none absolute bottom-3 left-3 z-20 rounded-tag px-2 py-1 text-[12px] leading-none font-medium text-ink-2 tabular-nums shadow-sheen">
            <span className="sr-only">Size: </span>
            {sizeLabel}
          </p>
        ) : null}
        {floorError ? (
          <div
            role="status"
            onPointerDown={(e) => e.stopPropagation()}
            className="fade-in absolute right-3 bottom-3 z-40 flex w-[min(19rem,calc(100%-1.5rem))] flex-col gap-3 rounded-panel border border-line bg-surface p-4 shadow-float"
          >
            <div className="flex items-start justify-between gap-2">
              <p className="text-[15px] leading-snug font-semibold text-ink">Floor AR unavailable here</p>
              <button
                type="button"
                aria-label="Close notice"
                onClick={() => setFloorError(false)}
                className="press-sm -mt-2.5 -mr-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink"
              >
                <X className="size-4" aria-hidden />
              </button>
            </div>
            <p className="text-[13px] text-pretty text-ink-2">
              This browser cannot start native floor tracking. Use Room Studio for instant live camera placement instead.
            </p>
            <Button size="sm" onClick={openRoomStudio} className="h-11 w-full">
              <Camera aria-hidden /> Open Room Studio
            </Button>
          </div>
        ) : null}
      </ModelStage>
    </FloatingDialog>
  );
}
