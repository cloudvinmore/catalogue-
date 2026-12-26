'use client';

import { useEffect, useRef, useState } from 'react';
import { Box, LoaderCircle, Rotate3d, RotateCcw, ScanQrCode, X } from 'lucide-react';
import { CopyButton } from '@/components/copy-button';
import { FloatingDialog } from '@/components/floating-dialog';
import { ModelStage, type ArPhase, type ModelStageHandle } from '@/components/product-3d-viewer';
import type { ShowcaseModel } from '@/components/product-3d-button';
import { Button } from '@/components/ui/button';
import { arAdvice, isHandheldUa, type ArProblem } from '@/lib/ar-launch';
import { rememberModelSize } from '@/components/model-size';
import { modelSizeLabel } from '@/lib/model-file';
import { cn } from '@/lib/utils';

/** A typed size longer than this would crowd the top bar: the model's measured size is shown instead. */
const SIZE_MAX = 36;

/** The product page without ?color=: the 3D model has one finish, and a colour code stays off presented screens. */
const productLink = () => window.location.origin + window.location.pathname;

/**
 * The 3D studio and the way into the room view (how each phone opens it: lib/ar-launch.ts). Fetched only when someone opens it.
 * No price, reference or watermark belongs in here.
 */
export default function Product3DModal({ model, name, productId, onClose }: { model: ShowcaseModel; name: string; productId: string; onClose: () => void }) {
  const stage = useRef<ModelStageHandle>(null);
  const [open, setOpen] = useState(true);
  const [handheld] = useState(() => isHandheldUa(navigator.userAgent, navigator.maxTouchPoints));
  const [spinning, setSpinning] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [size, setSize] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [ar, setAr] = useState<ArPhase>('idle');
  const [panel, setPanel] = useState<'qr' | ArProblem | null>(null);
  const opening = ar === 'opening';

  // Unmount after the dialog's own exit, so it leaves whole.
  useEffect(() => {
    if (open) return;
    const t = setTimeout(onClose, 220);
    return () => clearTimeout(t);
  }, [open, onClose]);

  function viewInRoom() {
    if (opening) return;
    // A headset is not handheld but can place the piece itself; a computer hands over to a phone.
    if (handheld || stage.current?.canPlace()) stage.current?.place();
    else setPanel((p) => (p === 'qr' ? null : 'qr'));
  }

  function resetView() {
    setSpinning(false);
    stage.current?.reset();
  }

  const typed = model.dimensions && model.dimensions.length <= SIZE_MAX ? model.dimensions : null;
  const sizeLabel = typed ?? size;

  return (
    <FloatingDialog
      open={open}
      onClose={() => setOpen(false)}
      title={name}
      note={
        // Keeps its line while the model is being measured, so the stage does not move.
        <span className={cn('mt-1 inline-flex rounded-full bg-tint px-2.5 py-1 text-[13px] leading-none font-medium text-ink-2 tabular-nums', !sizeLabel && 'invisible')}>
          {sizeLabel ?? 'Size'}
        </span>
      }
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
            aria-label="Auto-spin"
            title="Auto-spin"
            onClick={() => setSpinning((on) => !on)}
            className={cn(spinning && ready && 'border-primary/40 bg-tint')}
          >
            <Rotate3d aria-hidden />
          </Button>
          <Button
            size="lg"
            disabled={handheld && !ready}
            aria-busy={opening}
            aria-expanded={handheld ? undefined : panel === 'qr'}
            onClick={viewInRoom}
            className="ml-auto min-w-0 px-6 max-sm:flex-1 max-sm:px-4"
          >
            {opening ? <LoaderCircle className="motion-safe:animate-spin" aria-hidden /> : <Box aria-hidden />}
            <span aria-live="polite">{opening ? 'Opening AR camera…' : 'View in your room'}</span>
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
        photoOf={name}
        spinning={spinning}
        onSpinStop={() => setSpinning(false)}
        onReady={(s) => {
          setReady(Boolean(s));
          setSize(s && modelSizeLabel(s));
          // The page's size line, when nobody has typed the dimensions.
          if (s) rememberModelSize(productId, modelSizeLabel(s));
        }}
        onArChange={(phase, problem) => {
          setAr(phase);
          if (problem) setPanel(problem);
          else if (phase !== 'idle') setPanel(null);
        }}
        className="min-h-0 flex-1 border-t border-line sm:h-[min(64dvh,40rem)] sm:flex-none"
      >
        {panel ? <RoomPanel kind={panel} onClose={() => setPanel(null)} /> : null}
      </ModelStage>
    </FloatingDialog>
  );
}

/** On a computer, the QR code that carries on by phone; on a phone, why the room view did not open and the one step that fixes it. */
function RoomPanel({ kind, onClose }: { kind: 'qr' | ArProblem; onClose: () => void }) {
  const [qr, setQr] = useState<string | null>(null);
  const advice = kind === 'qr' ? null : arAdvice(kind, navigator.userAgent);

  useEffect(() => {
    if (kind !== 'qr') return;
    let live = true;
    void import('qrcode')
      .then((QRCode) => QRCode.toDataURL(productLink(), { errorCorrectionLevel: 'M', margin: 4, width: 480 }))
      .then((url) => live && setQr(url))
      .catch((err: unknown) => console.error('[3d] QR code', err));
    return () => {
      live = false;
    };
  }, [kind]);

  return (
    <div
      role={advice ? 'alert' : 'status'}
      onPointerDown={(e) => e.stopPropagation()}
      className={cn(
        'fade-in absolute right-3 bottom-3 z-40 flex flex-col gap-3 rounded-panel border border-line bg-surface p-4 shadow-float',
        advice ? 'w-[min(22rem,calc(100%-1.5rem))]' : 'w-[min(17.5rem,calc(100%-1.5rem))]',
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <p className="text-[15px] leading-snug font-semibold text-ink">{advice ? advice.title : 'Continue on your phone'}</p>
        <button
          type="button"
          aria-label="Close this message"
          onClick={onClose}
          className="press-sm -mt-3 -mr-3 flex size-11 shrink-0 items-center justify-center rounded-full text-muted transition-colors hover:bg-tint hover:text-ink"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      {advice ? (
        <>
          <p className="text-sm text-pretty text-ink-2">{advice.body}</p>
          {advice.action === 'reload' ? (
            <Button variant="outline" onClick={() => window.location.reload()}>
              Reload page
            </Button>
          ) : (
            <CopyButton text={productLink()} label="Copy link" />
          )}
        </>
      ) : (
        <>
          <div className="mx-auto flex size-44 items-center justify-center overflow-hidden rounded-field border border-line bg-surface">
            {qr ? <img src={qr} alt="QR code for this product page" className="size-full" /> : <ScanQrCode className="size-8 text-muted" aria-hidden />}
          </div>
          <p className="text-[13px] text-pretty text-ink-2">Scan with your phone camera, then tap View in 3D and View in your room.</p>
        </>
      )}
    </div>
  );
}
