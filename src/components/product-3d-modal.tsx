'use client';

import { useEffect, useRef, useState } from 'react';
import { Rotate3d, RotateCcw, ScanQrCode, Smartphone, X } from 'lucide-react';
import { FloatingDialog } from '@/components/floating-dialog';
import { ModelStage, type ModelStageHandle } from '@/components/product-3d-viewer';
import type { ShowcaseModel } from '@/components/product-3d-button';
import { Button } from '@/components/ui/button';
import { modelSizeLabel } from '@/lib/model-file';
import { cn } from '@/lib/utils';

/** A phone or tablet, by what the browser says of itself (an iPad calls itself a Mac, but a Mac has no touch screen). */
function isHandheld(): boolean {
  const ua = navigator.userAgent;
  return /Android|iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

/** A typed size longer than this would cover the piece: the model's own size is shown then. */
const SIZE_MAX = 36;

/** The 3D viewer: the whole screen on a phone, a wide centred panel from 640px. Loaded only when someone opens it. */
export default function Product3DModal({ model, name, onClose }: { model: ShowcaseModel; name: string; onClose: () => void }) {
  const stage = useRef<ModelStageHandle>(null);
  const [open, setOpen] = useState(true);
  const [handheld] = useState(isHandheld);
  const [spinning, setSpinning] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [size, setSize] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [panel, setPanel] = useState<'qr' | 'unsupported' | null>(null);

  // Unmount after the dialog's own exit, so it leaves whole.
  useEffect(() => {
    if (open) return;
    const t = setTimeout(onClose, 220);
    return () => clearTimeout(t);
  }, [open, onClose]);

  function viewInRoom() {
    const viewer = stage.current;
    if (!viewer) return;
    if (!handheld) return setPanel((p) => (p ? null : 'qr'));
    if (!viewer.canPlace()) return setPanel('unsupported');
    setPanel(null);
    setPlacing(true);
    // No await before this call: the phone only opens its room view straight from the tap.
    viewer
      .place()
      .catch((err: unknown) => {
        console.error('[3d] room view did not open', err);
        setPanel('unsupported');
      })
      .finally(() => setPlacing(false));
  }

  function resetView() {
    setSpinning(false); // or the opening view would turn away again at once
    stage.current?.reset();
  }

  const typed = model.dimensions && model.dimensions.length <= SIZE_MAX ? model.dimensions : null;
  const sizeLabel = typed ?? size;

  return (
    <FloatingDialog
      open={open}
      onClose={() => setOpen(false)}
      title={name}
      note={model.manyColours ? 'Drag to turn it. The model shows one finish.' : 'Drag to turn it, pinch to zoom.'}
      size="xl"
      mobileFullScreen
      closeOnBackdrop={false}
      focusSelector={null}
      bodyClassName="gap-0 overflow-hidden p-0 sm:p-0"
      footer={
        <div className="flex items-center gap-2">
          <Button variant="outline" disabled={!ready} onClick={resetView} aria-label="Reset view" title="Reset view" className="max-sm:size-12 max-sm:px-0">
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
          <Button
            size="lg"
            disabled={!ready || placing}
            onClick={viewInRoom}
            aria-expanded={handheld ? undefined : panel === 'qr'}
            className="ml-auto min-w-0 px-5 max-sm:flex-1"
          >
            <Smartphone aria-hidden /> {placing ? 'Opening…' : 'View in your room'}
          </Button>
        </div>
      }
    >
      <ModelStage
        ref={stage}
        src={model.src}
        iosSrc={model.iosSrc}
        placement={model.placement}
        poster={model.poster}
        alt={`3D model of ${name}`}
        spinning={spinning}
        onSpinStop={() => setSpinning(false)}
        onReady={(s) => {
          setReady(Boolean(s));
          setSize(s && modelSizeLabel(s));
        }}
        onPlaceFailed={() => setPanel('unsupported')}
        className="min-h-0 flex-1 border-t border-line sm:h-[min(60dvh,38rem)] sm:flex-none"
      >
        {model.overlay ? <div className="pointer-events-none absolute inset-0 z-20">{model.overlay}</div> : null}
        {ready && sizeLabel ? (
          <p className="glass fade-in pointer-events-none absolute bottom-3 left-3 z-20 rounded-tag px-2 py-1 text-[12px] leading-none font-medium text-ink-2 tabular-nums shadow-sheen">
            <span className="sr-only">Size: </span>
            {sizeLabel}
          </p>
        ) : null}
        {panel ? <RoomPanel kind={panel} onClose={() => setPanel(null)} /> : null}
      </ModelStage>
    </FloatingDialog>
  );
}

/** What someone reads when this device cannot place the model itself. */
function RoomPanel({ kind, onClose }: { kind: 'qr' | 'unsupported'; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    if (kind !== 'qr') return;
    let live = true;
    // This page without its ?color=: the model has one finish, and a colour code stays off a presented screen. Black on white and a full quiet zone, so any camera reads it from a monitor.
    void import('qrcode')
      .then((QRCode) => QRCode.toDataURL(window.location.origin + window.location.pathname, { errorCorrectionLevel: 'M', margin: 4, width: 480 }))
      .then((url) => live && setQr(url))
      .catch((err: unknown) => console.error('[3d] QR code', err));
    return () => {
      live = false;
    };
  }, [kind]);

  return (
    <div
      role="status"
      onPointerDown={(e) => e.stopPropagation()}
      className="fade-in absolute right-3 bottom-3 z-40 flex w-[min(17rem,calc(100%-1.5rem))] flex-col gap-3 rounded-panel border border-line bg-surface p-4 shadow-float"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] leading-snug font-semibold text-ink">{kind === 'qr' ? 'View in your room on a phone' : 'This browser cannot open the room view'}</p>
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="press-sm -mt-2.5 -mr-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {kind === 'qr' ? (
        <>
          <div className="mx-auto flex size-44 items-center justify-center overflow-hidden rounded-field border border-line bg-white">
            {qr ? <img src={qr} alt="QR code for this product page" className="size-full" /> : <ScanQrCode className="size-8 text-muted" aria-hidden />}
          </div>
          <p className="text-[13px] text-pretty text-ink-2">Scan with a phone that is signed in, tap View in 3D, then View in your room.</p>
        </>
      ) : (
        <p className="text-[13px] text-pretty text-ink-2">Open this page in Chrome on Android or Safari on iPhone. Some older phones cannot place furniture in a room.</p>
      )}
    </div>
  );
}
