'use client';

import { useState } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { Clock, EyeOff, Loader2, MonitorPlay, Presentation, Tag } from 'lucide-react';
import { beginPresenting } from '@/app/(internal)/actions';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { SlideshowSetupDialog } from '@/components/slideshow-setup-dialog';
import { Button } from '@/components/ui/button';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { parseBrandView, type BrandView } from '@/lib/catalogue-shared';
import { autoKioskOn, setAutoKiosk } from '@/lib/kiosk-shared';
import { PRESENT_POOL_LABEL, presentHomePath, type PresentPrices } from '@/lib/present-shared';
import { cn } from '@/lib/utils';

type Props = {
  /** May start Present mode (view_mrp). Without it the dialog holds the slideshow only. */
  canPresent: boolean;
  /** The remembered catalogue; the `?brand=` on the catalogue page wins over it unless `poolFixed`. */
  pool: BrandView;
  /** A customer visit is open: the catalogue is that visit's own, never the address's. */
  poolFixed: boolean;
};

/** Home lobby trigger that opens the same Slideshow setup dialog as Present. */
export function SlideshowSetupButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className={cn(
          'press inline-flex h-11 items-center gap-2 rounded-full border border-line bg-surface px-4 text-sm font-medium text-ink hover:bg-tint',
          className,
        )}
      >
        <MonitorPlay className="size-4 text-muted" aria-hidden />
        <span>Showroom slideshow</span>
      </button>
      <SlideshowSetupDialog open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The button that opens the showroom choices. Only for people who may show the screen to a customer (`showroom`). */
export function PresentButton({ className, compact = false, ...props }: Props & { className?: string; /** A phone shows the word without its icon, to fit beside the price switch. */ compact?: boolean }) {
  const [open, setOpen] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)} className={cn('hit-44', compact && 'h-11 max-md:px-3.5', className)} title="Present">
        <Presentation className={cn('size-4', compact && 'max-md:hidden')} aria-hidden /> Present
      </Button>
      <PresentDialog
        open={open}
        onClose={() => setOpen(false)}
        onOpenSlideshowSetup={() => {
          setOpen(false);
          setSetupOpen(true);
        }}
        {...props}
      />
      <SlideshowSetupDialog open={setupOpen} onClose={() => setSetupOpen(false)} />
    </>
  );
}

/**
 * Turning the screen to a customer: Present mode with MRP or without prices (each confirmed once, naming the catalogue the screen
 * will be locked to), the slideshow setup dialog, and this device's switch for starting the idle showcase by itself.
 */
export function PresentDialog({
  open,
  onClose,
  onOpenSlideshowSetup,
  canPresent,
  pool: remembered,
  poolFixed,
}: Props & { open: boolean; onClose: () => void; onOpenSlideshowSetup?: () => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  // The pool as the person sees it now: `/promotions` or the catalogue's own `?brand=`.
  // During a customer visit, Promotions stays presentable when the salesperson has opened `/promotions`.
  const urlPool = pathname === '/promotions' ? 'PROMO' : pathname === '/catalogue' ? parseBrandView(params.get('brand')) : null;
  const pool: BrandView = poolFixed ? (urlPool === 'PROMO' ? 'PROMO' : remembered) : (urlPool ?? remembered);
  const [confirm, setConfirm] = useState<PresentPrices | null>(null);
  const [busy, setBusy] = useState(false);
  const [fallbackSetupOpen, setFallbackSetupOpen] = useState(false);

  function close() {
    setConfirm(null);
    onClose();
  }

  function openSlideshow() {
    if (onOpenSlideshowSetup) {
      setConfirm(null);
      onOpenSlideshowSetup();
      return;
    }
    setConfirm(null);
    onClose();
    setFallbackSetupOpen(true);
  }

  // A full page load afterwards (to the catalogue, the only place a locked screen starts), so nothing loaded for staff stays in
  // the browser's router.
  async function start(prices: PresentPrices) {
    setBusy(true);
    try {
      const res = await beginPresenting(pool, prices);
      if (!res.ok) throw new Error(res.error);
      window.location.replace(presentHomePath(pool));
    } catch {
      setBusy(false);
      showFlash('Unable to start the presentation. Check your connection and try again.');
    }
  }

  return (
    <>
      <FloatingDialog
        open={open}
        onClose={close}
        title={confirm ? `Start presentation: ${PRESENT_POOL_LABEL[pool]}` : 'Present'}
        size="sm"
        busy={busy}
        focusSelector={null}
        footer={
          confirm ? (
            <DialogActions>
              <Button variant="ghost" onClick={() => setConfirm(null)} disabled={busy}>
                Back
              </Button>
              <Button onClick={() => void start(confirm)} disabled={busy}>
                {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Presentation aria-hidden />}
                Start presentation
              </Button>
            </DialogActions>
          ) : undefined
        }
      >
        {confirm ? (
          <p className="text-sm text-pretty text-ink-2">
            Only this catalogue is shown, {confirm === 'mrp' ? 'with MRP' : 'without prices'}. Your password is required to exit.
          </p>
        ) : (
          <Choices canPresent={canPresent} onPick={setConfirm} onOpenSlideshow={openSlideshow} />
        )}
      </FloatingDialog>
      {!onOpenSlideshowSetup ? (
        <SlideshowSetupDialog open={fallbackSetupOpen} onClose={() => setFallbackSetupOpen(false)} />
      ) : null}
    </>
  );
}

/** Mounted only while the dialog is open (never on the server), so the stored switch can be read straight away. */
function Choices({
  canPresent,
  onPick,
  onOpenSlideshow,
}: {
  canPresent: boolean;
  onPick: (prices: PresentPrices) => void;
  onOpenSlideshow: () => void;
}) {
  const [auto, setAuto] = useState(autoKioskOn);
  return (
    <SettingsGroup>
      {canPresent ? (
        <>
          <SettingsRow icon={<Tag />} label="With MRP" onClick={() => onPick('mrp')} />
          <SettingsRow icon={<EyeOff />} label="Without prices" onClick={() => onPick('none')} />
        </>
      ) : null}
      <SettingsRow
        icon={<MonitorPlay />}
        label="Showroom slideshow"
        value="Choose what plays, full screen"
        onClick={onOpenSlideshow}
      />
      <button
        type="button"
        role="switch"
        aria-checked={auto}
        onClick={() => {
          setAutoKiosk(!auto);
          setAuto(!auto);
        }}
        className="flex min-h-14 w-full items-center gap-3.5 px-4 py-3 text-left transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        {/* The same icon slot as the rows above, so all four labels start on one line. */}
        <span aria-hidden className="flex size-6 shrink-0 items-center justify-center text-ink-2 [&_svg]:size-5">
          <Clock />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] leading-snug font-medium text-ink">Start slideshow when idle</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-muted">After 5 minutes without use, on this device</span>
        </span>
        <span aria-hidden className={cn('flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors', auto ? 'bg-primary' : 'bg-line-strong')}>
          <span className={cn('size-5 rounded-full bg-surface shadow-sm transition-transform motion-reduce:transition-none', auto && 'translate-x-4')} />
        </span>
      </button>
    </SettingsGroup>
  );
}
