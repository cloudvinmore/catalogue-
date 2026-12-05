'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ChevronDown, LayoutGrid } from 'lucide-react';
import { AnimatePresence, m } from 'motion/react';
import { SETTLE } from '@/components/motion/presets';
import { NavIcon } from '@/components/nav-links';
import { isActive, type NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';

/**
 * The top bar's menu for every destination the five-tab dock has no room for: "More" pages (Claims, Team, Customers for the owner)
 * and the "Manage" pages (admin for the owner; Products, QR stickers and Staff photos for catalogue and media editors). Same on
 * every screen size, since the sidebar is gone. Lists only what `navPlacement` puts here, which already follows the person's flags.
 */
export function ShellMenu({ more, manage }: { more: NavItem[]; manage: NavItem[] }) {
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

  if (!more.length && !manage.length) return null;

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
            {group(manage.length && more.length ? 'Go to' : null, more)}
            {group(more.length ? 'Manage' : null, manage)}
          </m.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
