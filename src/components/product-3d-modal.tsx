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

/** A typed size longer than this would crowd the top bar: the model's measured size is shown instead. */
const SIZE_MAX = 36;

/**
 * Minimal 360° 3D Studio + Native Real AR modal (Google Scene Viewer on Android, Apple AR Quick Look on iPhone).
 * Dynamically loaded only when the user opens the 3D viewer (0 KB in initial page bundles).
 */
export default function Product3DModal({ model, name, onClose }: { model: ShowcaseModel; name: string; onClose: () => void }) {
  const stage = useRef<ModelStageHandle>(null);
  const [open, setOpen] = useState(true);
  const [handheld] = useState(isHandheld);
  const [spinning, setSpinning] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [size, setSize] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [canAr, setCanAr] = useState<boolean | null>(null);
  const [placing, setPlacing] = useState(false);
  const [panel, setPanel] = useState<'qr' | 'unsupported' | null>(null);

  // Unmount after the dialog's own exit, so it leaves whole.
  useEffect(() => {
    if (open) return;
    const t = setTimeout(onClose, 220);
    return () => clearTimeout(t);
  }, [open, onClose]);

  function launchNativeAr() {
    const viewer = stage.current;
    if (!viewer || !viewer.canPlace()) {
      setCanAr(false);
      setPanel(handheld ? 'unsupported' : 'qr');
      return;
    }
    setPanel(null);
    setPlacing(true);
    // Synchronous call straight from the tap gesture: mobile browsers require no await before activateAR().
    viewer
      .place()
      .catch((err: unknown) => {
        console.error('[3d] native AR did not open', err);
        setPanel('unsupported');
      })
      .finally(() => setPlacing(false));
  }

  function resetView() {
    setSpinning(false);
    stage.current?.reset();
  }

  const typed = model.dimensions && model.dimensions.length <= SIZE_MAX ? model.dimensions : null;
  const sizeLabel = typed ?? size;
  const showQrFallback = canAr === false || (canAr === null && !handheld);

  return (
    <FloatingDialog
      open={open}
      onClose={() => setOpen(false)}
      title={name}
      note={sizeLabel ?? undefined}
      size="xl"
      mobileFullScreen
      closeOnBackdrop={false}
      focusSelector={null}
      bodyClassName="gap-0 overflow-hidden p-0 sm:p-0"
      footer={
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            disabled={!ready}
            onClick={resetView}
            aria-label="Reset view"
            title="Reset view"
          >
            <RotateCcw aria-hidden />
          </Button>
          <Button
            variant="outline"
            size="icon"
            disabled={!ready}
            aria-pressed={spinning}
            aria-label={spinning ? 'Pause auto-spin' : 'Auto-spin'}
            title={spinning ? 'Pause auto-spin' : 'Auto-spin'}
            onClick={() => setSpinning((on) => !on)}
            className={cn(spinning && ready && 'border-primary/40 bg-tint')}
          >
            <Rotate3d aria-hidden />
          </Button>
          {showQrFallback ? (
            <Button
              variant="outline"
              onClick={() => setPanel((p) => (p === 'qr' ? null : 'qr'))}
              aria-expanded={panel === 'qr'}
              className="ml-auto min-w-0 px-4 max-sm:flex-1 max-sm:px-3.5 max-sm:text-[13px]"
            >
              <Smartphone aria-hidden /> View in your room on phone
            </Button>
          ) : (
            <Button
              size="lg"
              disabled={!ready || placing}
              onClick={launchNativeAr}
              className="ml-auto min-w-0 px-6 max-sm:flex-1"
            >
              <Smartphone aria-hidden /> {placing ? 'Opening…' : 'View in your room'}
            </Button>
          )}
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
        onCanPlaceChange={(ok) => setCanAr(ok)}
        onPlaceFailed={() => setPanel('unsupported')}
        className="min-h-0 flex-1 border-t border-line sm:h-[min(64dvh,40rem)] sm:flex-none"
      >
        {panel ? <RoomPanel kind={panel} onClose={() => setPanel(null)} /> : null}
      </ModelStage>
    </FloatingDialog>
  );
}

/** Quiet QR card (desktop/non-AR) or browser guidance when native AR is unavailable. */
function RoomPanel({ kind, onClose }: { kind: 'qr' | 'unsupported'; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);

  useEffect(() => {
    if (kind !== 'qr') return;
    let live = true;
    // Product URL without ?color=: the 3D model has one finish, and a colour code stays off presented screens.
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
      className="fade-in absolute right-3 bottom-3 z-40 flex w-[min(17.5rem,calc(100%-1.5rem))] flex-col gap-3 rounded-panel border border-line bg-surface p-4 shadow-float"
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] leading-snug font-semibold text-ink">
          {kind === 'qr' ? 'View in your room on phone' : 'Room view unavailable in this browser'}
        </p>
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
          <div className="mx-auto flex size-44 items-center justify-center overflow-hidden rounded-field border border-line bg-surface">
            {qr ? <img src={qr} alt="QR code for this product page" className="size-full" /> : <ScanQrCode className="size-8 text-muted" aria-hidden />}
          </div>
          <p className="text-[13px] text-pretty text-ink-2">Scan with a phone to open this product, then tap View in 3D and View in your room.</p>
        </>
      ) : (
        <p className="text-[13px] text-pretty text-ink-2">Open this page in Chrome on Android or Safari on iPhone to place this piece in your room.</p>
      )}
    </div>
  );
}
