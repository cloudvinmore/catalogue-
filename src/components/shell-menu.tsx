'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, EyeOff, LayoutGrid, MonitorPlay, Presentation } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { setPresentMode } from '@/app/(internal)/actions';
import { showFlash } from '@/components/flash';
import { SETTLE } from '@/components/motion/presets';
import { NavIcon } from '@/components/nav-links';
import { autoKioskOn, KIOSK_RETURN_KEY, setAutoKiosk } from '@/lib/kiosk-shared';
import { isActive, type NavItem } from '@/lib/nav';
import { presentAllows, type PresentPrices } from '@/lib/present-shared';
import { cn } from '@/lib/utils';

/**
 * The top bar's menu for every destination the five-tab dock has no room for: "More" pages (Team, Customers for the owner)
 * and the "Manage" pages (admin for the owner; Products, QR stickers and Staff photos for catalogue and media editors). Same on
 * every screen size, since the sidebar is gone. Lists only what `navPlacement` puts here, which already follows the person's flags.
 * With `kiosk` (view_catalogue) it also launches the Showroom Kiosk and holds this device's auto-start switch.
 * With `present` (view_mrp too) it starts Present mode, with MRP or without prices.
 */
export function ShellMenu({ more, manage, kiosk = false, present = false }: { more: NavItem[]; manage: NavItem[]; kiosk?: boolean; present?: boolean }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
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
          'press-sm flex h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-semibold transition-colors sm:border sm:px-3.5',
          current ? 'text-ink sm:border-primary/40 sm:bg-surface' : 'text-ink-2 hover:text-ink sm:border-line sm:bg-surface/70 sm:hover:border-line-strong',
        )}
      >
        <LayoutGrid className={cn('size-[18px]', current && 'text-primary')} strokeWidth={1.8} aria-hidden />
        <span className="hidden sm:inline">{label}</span>
        <ChevronDown className={cn('hidden size-3.5 transition-transform duration-200 sm:block', open && 'rotate-180')} aria-hidden />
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
            {present ? <PresentGroup /> : null}
            {kiosk ? <KioskGroup /> : null}
            {group(manage.length || kiosk ? 'Go to' : null, more)}
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}

const PRESENT_CHOICES: { prices: PresentPrices; label: string; Icon: typeof EyeOff }[] = [
  { prices: 'mrp', label: 'Present with MRP', Icon: Presentation },
  { prices: 'none', label: 'Present without prices', Icon: EyeOff },
];

/** Turn the screen to the customer. A full page load afterwards, so nothing loaded for staff stays in the browser's router. */
function PresentGroup() {
  const [busy, setBusy] = useState(false);

  async function present(prices: PresentPrices) {
    setBusy(true);
    try {
      const res = await setPresentMode(true, prices);
      if (!res.ok) throw new Error(res.error);
      window.location.replace(presentAllows(window.location.pathname) ? window.location.pathname + window.location.search : '/catalogue');
    } catch {
      setBusy(false);
      showFlash('Could not start Present mode. Check the connection and try again.');
    }
  }

  return (
    <div className="py-1">
      <p className="micro px-3 pt-1.5 pb-1 text-muted">Present mode</p>
      {PRESENT_CHOICES.map(({ prices, label, Icon }) => (
        <button
          key={prices}
          type="button"
          disabled={busy}
          onClick={() => void present(prices)}
          className="flex min-h-11 w-full items-center gap-3 rounded-field px-3 text-left text-sm font-medium text-ink-2 transition-colors hover:bg-tint/70 hover:text-ink disabled:opacity-60"
        >
          <Icon className="size-[18px]" strokeWidth={1.6} aria-hidden />
          {label}
        </button>
      ))}
    </div>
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
