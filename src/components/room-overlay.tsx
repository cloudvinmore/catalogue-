'use client';

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { Check, Download, Share2, X } from 'lucide-react';
import { Button, buttonVariants } from '@/components/ui/button';
import { roomPhotoName } from '@/lib/ar-photo';
import { cn } from '@/lib/utils';

/*
 * What lies over the live camera in the Android room view: one line of help, Close and the shutter. <model-viewer> shows its
 * children over the camera only while that view is open. The iPhone has its own shutter in Quick Look and never shows any of this.
 * A touch on a button, a link or anything marked `data-pointer-coalesce` does not reach the furniture (the library's own rule).
 * No price, reference or watermark belongs in here, and none of it is ever part of the photo.
 */

type RoomCamera = Pick<typeof import('@/lib/ar-photo-capture'), 'canTakeRoomPhoto' | 'takeRoomPhoto'>;

/** How long the screen stays empty for a screenshot made with the phone's own buttons. */
const CLEAR_MS = 3000;
/** A notice leaves by itself; the shutter brings it back. */
const HELP_MS = 12_000;
const FLASH_MS = 160;

type Photo = { url: string; file: File };
/** `taking`: shutter pressed. `help`: this phone cannot do it for us. `clear`: nothing over the camera. `again`: try once more. */
type Step = 'idle' | 'taking' | 'help' | 'clear' | 'again';

/**
 * How many photos of this product this phone has taken, the new one included. Android asks about a repeated file name, and that
 * question could open behind the room view.
 */
function nextPhoto(product: string): number {
  const key = 'indfurn_room_photos';
  try {
    const counts = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, number>;
    const nth = (Number(counts[product]) || 0) + 1;
    localStorage.setItem(key, JSON.stringify({ ...counts, [product]: nth }));
    return nth;
  } catch {
    return 1; // storage switched off
  }
}

export function RoomOverlay({
  wall,
  placed,
  camera,
  photoOf,
}: {
  wall: boolean;
  /** The piece stands on the floor or hangs on the wall. */
  placed: boolean;
  camera: RefObject<RoomCamera | null>;
  photoOf: string;
}) {
  const [step, setStep] = useState<Step>('idle');
  const [flash, setFlash] = useState(0);
  const [photo, setPhoto] = useState<Photo | null>(null);
  const shutter = useRef<HTMLButtonElement>(null);
  /** The room view on screen now: an answer that arrives after it was closed is thrown away. */
  const view = useRef(0);
  const url = useRef<string | null>(null);

  const dropPhoto = useCallback(() => {
    setPhoto(null);
    const old = url.current;
    url.current = null;
    // A moment later, so a download that was just started still finds it.
    if (old) setTimeout(() => URL.revokeObjectURL(old), 1000);
  }, []);

  // Leaving the room, or the page, leaves nothing behind.
  useEffect(() => {
    if (!placed) return;
    return () => {
      view.current += 1;
      setStep('idle');
      setFlash(0);
      dropPhoto();
    };
  }, [placed, dropPhoto]);

  useEffect(() => {
    if (step !== 'clear' && step !== 'again' && step !== 'help') return;
    const t = setTimeout(() => setStep('idle'), step === 'help' ? HELP_MS : CLEAR_MS);
    return () => clearTimeout(t);
  }, [step]);

  async function take() {
    if (step === 'taking') return;
    if (!camera.current?.canTakeRoomPhoto()) return setStep('help');
    const now = view.current;
    setStep('taking');
    setFlash((n) => n + 1);
    navigator.vibrate?.(20);
    const result = await camera.current.takeRoomPhoto();
    if (now !== view.current) return;
    if (!result.ok) return setStep(result.reason === 'camera' ? 'help' : 'again');
    const file = new File([result.blob], roomPhotoName(photoOf, nextPhoto(photoOf)), { type: 'image/jpeg' });
    url.current = URL.createObjectURL(file);
    setPhoto({ url: url.current, file });
    setStep('idle');
  }

  function backToRoom() {
    dropPhoto();
    // The shutter is hidden from the keyboard until this render is done.
    requestAnimationFrame(() => shutter.current?.focus({ preventScroll: true }));
  }

  const covered = photo !== null || step === 'clear';
  const line =
    'glass-scrim pointer-events-none absolute inset-x-0 bottom-[calc(7.25rem+env(safe-area-inset-bottom))] mx-auto hidden w-fit max-w-[calc(100%-2rem)] rounded-full px-4 py-2 text-center text-sm font-medium text-balance text-on-scrim';

  return (
    <>
      {/* The library shows this slot only while the room is on screen, and ends the view on a tap. It must always be here: without it the library draws its own. */}
      <button
        type="button"
        slot="exit-webxr-ar-button"
        aria-label="Close room view"
        className={cn('glass-scrim press-sm absolute top-[calc(0.75rem+env(safe-area-inset-top))] right-3 flex size-12 items-center justify-center rounded-full text-on-scrim', covered && 'invisible')}
      >
        <X className="size-5" aria-hidden />
      </button>

      {covered || step === 'help' || step === 'again' ? null : (
        <>
          <p className={cn(line, 'group-[[ar-status=session-started]]/ar:block')}>Point at the {wall ? 'wall' : 'floor'} and move slowly</p>
          <p className={cn(line, 'animate-[fade-in_300ms_6s_reverse_both] group-[[ar-status=object-placed]]/ar:block')}>Move slowly · Pinch to resize</p>
        </>
      )}

      {placed ? (
        <>
          {step === 'help' || step === 'again' ? (
            <div
              role="status"
              data-pointer-coalesce=""
              className="glass-scrim fade-in pointer-events-auto absolute inset-x-4 bottom-[calc(7.25rem+env(safe-area-inset-bottom))] mx-auto flex w-fit max-w-sm items-center gap-3 rounded-panel py-2 pr-2 pl-4 text-sm font-medium text-on-scrim"
            >
              <p className={cn('text-pretty', step === 'again' && 'py-2 pr-2')}>
                {step === 'help' ? 'Press Power + Volume Down to save a photo on this phone' : 'Point at the piece and try again'}
              </p>
              {step === 'help' ? (
                <button
                  type="button"
                  aria-label="Clean view for screenshot"
                  onClick={() => setStep('clear')}
                  className="press-sm h-11 shrink-0 rounded-full bg-on-scrim px-4 font-semibold text-scrim"
                >
                  Clean view
                </button>
              ) : null}
            </div>
          ) : null}

          <button
            ref={shutter}
            type="button"
            aria-label="Take photo"
            aria-busy={step === 'taking'}
            onClick={take}
            className={cn(
              'group/shutter fade-in pointer-events-auto absolute inset-x-0 bottom-[calc(2rem+env(safe-area-inset-bottom))] mx-auto flex size-16 items-center justify-center rounded-full border-[3px] border-on-scrim bg-scrim/25 shadow-float outline-offset-4 focus-visible:outline-2 focus-visible:outline-on-scrim',
              covered && 'invisible',
            )}
          >
            <span className="size-[50px] rounded-full bg-on-scrim transition-[scale] duration-150 ease-[var(--ease-arch)] group-active/shutter:scale-[0.86]" />
          </button>
        </>
      ) : null}

      {flash > 0 ? (
        <div
          key={flash}
          aria-hidden
          style={{ animationDuration: `${FLASH_MS}ms` }}
          className="pointer-events-none absolute inset-0 animate-[fade-in_160ms_ease-out_reverse_both] bg-white motion-reduce:hidden"
        />
      ) : null}

      {photo ? <PhotoSheet photo={photo} onBack={backToRoom} /> : null}
    </>
  );
}

/** The photo, and what to do with it. The room view stays open underneath, with the piece where it was. */
function PhotoSheet({ photo, onBack }: { photo: Photo; onBack: () => void }) {
  const [saved, setSaved] = useState(false);
  const [problem, setProblem] = useState(false);
  const [canShare] = useState(() => Boolean(navigator.canShare?.({ files: [photo.file] })));
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus({ preventScroll: true }), []);

  async function share() {
    setProblem(false);
    try {
      await navigator.share({ files: [photo.file] });
    } catch (err) {
      if ((err as Error).name === 'AbortError') return; // closed without choosing
      console.error('[3d] share', err);
      setProblem(true);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="room-photo-title"
      data-pointer-coalesce=""
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.stopPropagation();
        onBack();
      }}
      className="fade-in pointer-events-auto absolute inset-0 flex flex-col bg-scrim/85"
    >
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 pt-[calc(1rem+env(safe-area-inset-top))] pb-4">
        <img src={photo.url} alt="Your room with the furniture in it" className="max-h-full max-w-full rounded-card object-contain shadow-float" />
      </div>
      <div className="rounded-t-gallery bg-surface px-5 pt-3 pb-[calc(1.25rem+env(safe-area-inset-bottom))] text-ink">
        <div className="mx-auto max-w-md">
          <div className="flex min-h-11 items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 ref={title} id="room-photo-title" tabIndex={-1} className="text-[17px] font-semibold outline-none">
                Your photo
              </h2>
              <p role="status" className={cn('text-sm text-pretty text-ink-2', problem && 'text-danger')}>
                {problem ? 'Sharing did not open. Save the photo, then send it from your gallery.' : saved ? 'Look under Downloads in your gallery app.' : null}
              </p>
            </div>
            <button type="button" aria-label="Close photo" onClick={onBack} className="press-sm -mr-2.5 flex size-11 shrink-0 items-center justify-center rounded-full text-muted">
              <X className="size-5" aria-hidden />
            </button>
          </div>
          <div className="mt-3 flex flex-col gap-2.5">
            <a
              href={photo.url}
              download={photo.file.name}
              onClick={() => setSaved(true)}
              className={cn(buttonVariants({ size: 'lg' }), 'w-full', saved && 'bg-soft text-ink hover:bg-soft')}
            >
              {saved ? <Check aria-hidden /> : <Download aria-hidden />}
              {saved ? 'Saved to gallery' : 'Save to gallery'}
            </a>
            <div className="flex gap-2.5">
              {canShare ? (
                <Button variant="outline" size="lg" onClick={share} className="flex-1 px-4">
                  <Share2 aria-hidden />
                  Share
                </Button>
              ) : null}
              <Button variant="outline" size="lg" onClick={onBack} className="flex-1 px-4">
                Take another
              </Button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
