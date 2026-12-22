'use client';

import { useState } from 'react';
import Link from '@/components/app-link';
import { usePathname, useSearchParams } from 'next/navigation';
import { EyeOff, Loader2, MonitorPlay, Presentation } from 'lucide-react';
import { beginPresenting } from '@/app/(internal)/actions';
import { showFlash } from '@/components/flash';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { SettingsGroup, SettingsRow } from '@/components/ui/settings-list';
import { parseBrandView, type BrandView } from '@/lib/catalogue-shared';
import { autoKioskOn, KIOSK_RETURN_KEY, setAutoKiosk } from '@/lib/kiosk-shared';
import { PRESENT_POOL_LABEL, type PresentPrices } from '@/lib/present-shared';
import { cn } from '@/lib/utils';

type Props = {
  /** May start Present mode (view_mrp). Without it the dialog holds the slideshow only. */
  canPresent: boolean;
  /** The remembered catalogue; the `?brand=` on the catalogue page wins over it unless `poolFixed`. */
  pool: BrandView;
  /** A customer visit is open: the catalogue is that visit's own, never the address's. */
  poolFixed: boolean;
};

/** The button that opens the showroom choices. Only for people who may show the screen to a customer (`showroom`). */
export function PresentButton({ className, ...props }: Props & { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="sm" aria-haspopup="dialog" onClick={() => setOpen(true)} className={cn('hit-44', className)}>
        <Presentation className="size-4" aria-hidden /> Present
      </Button>
      <PresentDialog open={open} onClose={() => setOpen(false)} {...props} />
    </>
  );
}

/**
 * Turning the screen to a customer: Present mode with MRP or without prices (each confirmed once, naming the catalogue the screen
 * will be locked to), the slideshow, and this device's switch for starting it by itself.
 */
export function PresentDialog({ open, onClose, canPresent, pool: remembered, poolFixed }: Props & { open: boolean; onClose: () => void }) {
  const pathname = usePathname();
  const params = useSearchParams();
  // The pool as the person sees it now: the catalogue's own ?brand= (the remembered cookie can lag a tap behind).
  const pool: BrandView = poolFixed ? remembered : (pathname === '/catalogue' ? parseBrandView(params.get('brand')) : null) ?? remembered;
  const [confirm, setConfirm] = useState<PresentPrices | null>(null);
  const [busy, setBusy] = useState(false);

  function close() {
    setConfirm(null);
    onClose();
  }

  // A full page load afterwards (to the catalogue, the only place a locked screen starts), so nothing loaded for staff stays in
  // the browser's router.
  async function start(prices: PresentPrices) {
    setBusy(true);
    try {
      const res = await beginPresenting(pool, prices);
      if (!res.ok) throw new Error(res.error);
      window.location.replace('/catalogue');
    } catch {
      setBusy(false);
      showFlash('Could not start Present mode. Check the connection and try again.');
    }
  }

  return (
    <FloatingDialog
      open={open}
      onClose={close}
      title={confirm ? `Lock Present mode to ${PRESENT_POOL_LABEL[pool]}?` : 'Present'}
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
              Start presenting
            </Button>
          </DialogActions>
        ) : undefined
      }
    >
      {confirm ? (
        <p className="text-sm text-pretty text-ink-2">The screen shows only this catalogue {confirm === 'mrp' ? 'with MRP' : 'without prices'}. Leaving needs your password.</p>
      ) : (
        <Choices canPresent={canPresent} onPick={setConfirm} />
      )}
    </FloatingDialog>
  );
}

/** Mounted only while the dialog is open (never on the server), so the stored switch can be read straight away. */
function Choices({ canPresent, onPick }: { canPresent: boolean; onPick: (prices: PresentPrices) => void }) {
  const [auto, setAuto] = useState(autoKioskOn);
  return (
    <SettingsGroup>
      {canPresent ? (
        <>
          <SettingsRow icon={<Presentation />} label="With MRP" value="The customer sees products and their MRP." onClick={() => onPick('mrp')} />
          <SettingsRow icon={<EyeOff />} label="Without prices" value="The customer sees products and no prices at all." onClick={() => onPick('none')} />
        </>
      ) : null}
      <Link
        href="/kiosk"
        onClick={() => {
          try {
            sessionStorage.setItem(KIOSK_RETURN_KEY, window.location.pathname + window.location.search);
          } catch {
            /* storage blocked */
          }
        }}
        className="press flex min-h-14 items-center gap-3.5 px-4 py-3 transition-colors hover:bg-tint/55 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
      >
        <MonitorPlay className="size-6 shrink-0 p-0.5 text-ink-2" strokeWidth={1.5} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] leading-snug font-medium text-ink">Slideshow</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-muted">New products play one after another, full screen.</span>
        </span>
      </Link>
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
        <span className="min-w-0 flex-1 pl-[2.375rem]">
          <span className="block text-[15px] leading-snug font-medium text-ink">Auto-slideshow after 5 minutes</span>
          <span className="mt-0.5 block text-[13px] leading-snug text-muted">Starts when this device is left idle.</span>
        </span>
        <span aria-hidden className={cn('flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors', auto ? 'bg-primary' : 'bg-line-strong')}>
          <span className={cn('size-5 rounded-full bg-surface shadow-sm transition-transform motion-reduce:transition-none', auto && 'translate-x-4')} />
        </span>
      </button>
    </SettingsGroup>
  );
}
