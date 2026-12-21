'use client';

import { useEffect, useRef, useState } from 'react';
import Link from '@/components/app-link';
import { usePathname, useSearchParams } from 'next/navigation';
import { ChevronDown, EyeOff, LayoutGrid, Loader2, MonitorPlay, Presentation } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { beginPresenting } from '@/app/(internal)/actions';
import { CountBadge } from '@/components/count-badge';
import { showFlash } from '@/components/flash';
import { SETTLE } from '@/components/motion/presets';
import { NavIcon } from '@/components/nav-links';
import { DialogActions, FloatingDialog } from '@/components/floating-dialog';
import { Button } from '@/components/ui/button';
import { parseBrandView, type BrandView } from '@/lib/catalogue-shared';
import { autoKioskOn, KIOSK_RETURN_KEY, setAutoKiosk } from '@/lib/kiosk-shared';
import { isActive, type NavItem } from '@/lib/nav';
import { PRESENT_POOL_LABEL, type PresentPrices } from '@/lib/present-shared';
import { cn } from '@/lib/utils';

/**
 * The top bar's menu for every destination the five-tab dock has no room for: "More" pages (Team, Customers for the owner)
 * and the "Manage" pages (admin for the owner; Products, QR stickers and Staff photos for catalogue and media editors). Same on
 * every screen size, since the sidebar is gone. Lists only what `navPlacement` puts here, which already follows the person's flags.
 * With `kiosk` (view_catalogue) it also launches the Showroom Kiosk and holds this device's auto-start switch.
 * With `present` (view_mrp too) it starts Present mode, with MRP or without prices: a one-step confirm names the catalogue the
 * screen will be locked to (`presentPool`, or the `?brand=` on the catalogue page; `poolFixed` while a customer visit is open: the
 * catalogue is that visit's own, never the address's) before anything is locked.
 */
export function ShellMenu({
  more,
  manage,
  kiosk = false,
  present = false,
  presentPool = 'BOTH',
  poolFixed = false,
  tight = false,
}: {
  more: NavItem[];
  manage: NavItem[];
  kiosk?: boolean;
  present?: boolean;
  presentPool?: BrandView;
  poolFixed?: boolean;
  /** The bar also holds Pending and / or Complaints: the label and border wait for 1280px instead of 768px. */
  tight?: boolean;
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<PresentPrices>('mrp');
  const [confirming, setConfirming] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  // The pool as the person sees it now: the catalogue's own ?brand= (the remembered cookie can lag a tap behind), else the remembered one.
  const pool: BrandView = poolFixed ? presentPool : (pathname === '/catalogue' ? parseBrandView(params.get('brand')) : null) ?? presentPool;
  const label = manage.length ? 'Manage' : 'More';
  const current = [...more, ...manage].some((i) => isActive(i, pathname));

  useEffect(() => setOpen(false), [pathname]);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);

  if (!more.length && !manage.length && !kiosk) return null;

  const group = (title: string | null, items: NavItem[]) =>
    items.length ? (
      <div className="py-1">
        {title ? <p className="micro px-3 pt-1.5 pb-1 text-muted">{title}</p> : null}
        <ul>
          {items.map((item) => {
            const active = isActive(item, pathname);
            return (
              <li key={item.href}>
                <Link
                  href={item.href}
                  aria-current={active ? 'page' : undefined}
                  className={cn('flex min-h-11 items-center gap-3 rounded-field px-3 text-sm transition-colors', active ? 'bg-tint font-semibold text-ink' : 'font-medium text-ink-2 hover:bg-tint/70 hover:text-ink')}
                >
                  <NavIcon icon={item.icon} className={cn('size-[18px]', active && 'text-primary')} strokeWidth={active ? 2 : 1.6} />
                  {item.label}
                  {item.badge ? <CountBadge n={item.badge} className="ml-auto" /> : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    ) : null;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={label}
        onClick={() => setOpen((v) => !v)}
        className={cn(
          'press-sm flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-semibold transition-colors',
          tight ? 'xl:border xl:px-3.5' : 'md:border md:px-3.5',
          current
            ? cn('text-ink', tight ? 'xl:border-primary/40 xl:bg-surface' : 'md:border-primary/40 md:bg-surface')
            : cn('text-ink-2 hover:text-ink', tight ? 'xl:border-line xl:bg-surface/70 xl:hover:border-line-strong' : 'md:border-line md:bg-surface/70 md:hover:border-line-strong'),
        )}
      >
        <LayoutGrid className={cn('size-[18px]', current && 'text-primary')} strokeWidth={1.8} aria-hidden />
        <span className={cn('hidden', tight ? 'xl:inline' : 'md:inline')}>{label}</span>
        <ChevronDown className={cn('hidden size-3.5 transition-transform duration-200', tight ? 'xl:block' : 'md:block', open && 'rotate-180')} aria-hidden />
      </button>
      <AnimatePresence>
        {open ? (
          <m.div
            initial={{ opacity: 0, scale: 0.96, y: -6 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.98, y: -3, transition: { duration: 0.14 } }}
            transition={SETTLE}
            className="absolute top-full right-0 z-50 mt-2 max-h-[70dvh] w-64 origin-top-right divide-y divide-line overflow-y-auto overscroll-contain rounded-card border border-line bg-surface p-1.5 shadow-float"
          >
            {group(more.length || kiosk ? 'Manage' : null, manage)}
            {present ? (
              <PresentGroup
                onPick={(prices) => {
                  setOpen(false);
                  setChoice(prices);
                  setConfirming(true);
                }}
              />
            ) : null}
            {kiosk ? <KioskGroup /> : null}
            {group(manage.length || kiosk ? 'Go to' : null, more)}
          </m.div>
        ) : null}
      </AnimatePresence>
      {present ? <PresentConfirm open={confirming} prices={choice} pool={pool} onClose={() => setConfirming(false)} /> : null}
    </div>
  );
}

const PRESENT_CHOICES: { prices: PresentPrices; label: string; Icon: typeof EyeOff }[] = [
  { prices: 'mrp', label: 'Present with MRP', Icon: Presentation },
  { prices: 'none', label: 'Present without prices', Icon: EyeOff },
];

/** The two ways to start. Each opens the confirm; nothing is locked until "Start presenting". */
function PresentGroup({ onPick }: { onPick: (prices: PresentPrices) => void }) {
  return (
    <div className="py-1">
      <p className="micro px-3 pt-1.5 pb-1 text-muted">Present mode</p>
      {PRESENT_CHOICES.map(({ prices, label, Icon }) => (
        <button
          key={prices}
          type="button"
          onClick={() => onPick(prices)}
          className="flex min-h-11 w-full items-center gap-3 rounded-field px-3 text-left text-sm font-medium text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink"
        >
          <Icon className="size-[18px]" strokeWidth={1.6} aria-hidden />
          {label}
        </button>
      ))}
    </div>
  );
}

/**
 * The one-step confirm: it says exactly which catalogue the screen locks to, then turns it to the customer. A full page load
 * afterwards (to the catalogue, the only place a locked screen starts), so nothing loaded for staff stays in the browser's router.
 */
function PresentConfirm({ open, prices, pool, onClose }: { open: boolean; prices: PresentPrices; pool: BrandView; onClose: () => void }) {
  const [busy, setBusy] = useState(false);

  async function start() {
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
      onClose={onClose}
      title={`Lock Present mode to ${PRESENT_POOL_LABEL[pool]}?`}
      note={`The screen shows only this catalogue ${prices === 'mrp' ? 'with MRP' : 'without prices'}. Leaving needs your password.`}
      size="sm"
      busy={busy}
      focusSelector={null}
      footer={
        <DialogActions>
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void start()} disabled={busy}>
            {busy ? <Loader2 className="animate-spin" aria-hidden /> : <Presentation aria-hidden />}
            Start presenting
          </Button>
        </DialogActions>
      }
    >
      <p className="text-sm text-ink-2">Hand the device to the customer once it has locked.</p>
    </FloatingDialog>
  );
}

/** Mounted only while the menu is open (never on the server), so the stored switch can be read straight away. */
function KioskGroup() {
  const [auto, setAuto] = useState(autoKioskOn);
  return (
    <div className="py-1">
      <p className="micro px-3 pt-1.5 pb-1 text-muted">Showroom</p>
      <Link
        href="/kiosk"
        onClick={() => {
          try {
            sessionStorage.setItem(KIOSK_RETURN_KEY, window.location.pathname + window.location.search);
          } catch {
            /* storage blocked */
          }
        }}
        className="flex min-h-11 items-center gap-3 rounded-field px-3 text-sm font-medium text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink"
      >
        <MonitorPlay className="size-[18px]" strokeWidth={1.6} aria-hidden />
        Showroom Kiosk
      </Link>
      <button
        type="button"
        role="switch"
        aria-checked={auto}
        onClick={() => {
          setAutoKiosk(!auto);
          setAuto(!auto);
        }}
        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-field px-3 py-1.5 text-left transition-colors hover:bg-tint/70"
      >
        <span className="min-w-0">
          <span className="block text-sm font-medium text-ink-2">Auto-Kiosk (5 min)</span>
          <span className="block text-xs text-muted">This device only</span>
        </span>
        <span aria-hidden className={cn('flex h-6 w-10 shrink-0 items-center rounded-full p-0.5 transition-colors', auto ? 'bg-primary' : 'bg-line-strong')}>
          <span className={cn('size-5 rounded-full bg-surface shadow-sm transition-transform motion-reduce:transition-none', auto && 'translate-x-4')} />
        </span>
      </button>
    </div>
  );
}
