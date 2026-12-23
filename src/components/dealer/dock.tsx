'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Armchair, House, MessageSquareWarning, ScanLine, ShoppingBag, Users } from 'lucide-react';
import { CountBadge } from '@/components/count-badge';
import { cartPieces, useCartLines, useHydrated } from '@/components/dealer/use-cart';
import { DOCK_ASIDE } from '@/components/ui/task-bar';
import { cn } from '@/lib/utils';

const CART = '/dealer/enquiry';

const TABS = [
  { href: '/dealer', label: 'Home', icon: House, also: [] as string[] },
  { href: '/dealer/catalogue', label: 'Catalogue', icon: Armchair, also: ['/dealer/products', '/dealer/p'] },
  { href: '/dealer/scan', label: 'Scan', icon: ScanLine, also: [] },
  { href: CART, label: 'Cart', icon: ShoppingBag, also: [] },
];

/** The fifth tab: the firm's own login manages its team, a team login follows complaints. Account is the header avatar. */
const TEAM = { href: '/dealer/team', label: 'Team', icon: Users, also: [] as string[] };
const COMPLAINTS = { href: '/dealer/complaints', label: 'Complaints', icon: MessageSquareWarning, also: [] as string[] };

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The Cart tab's icon with the number of items. It bounces when something is added, never on page load. */
function CartIcon({ count, pieces, active }: { count: number; pieces: number; active: boolean }) {
  const hydrated = useHydrated();
  const icon = useRef<HTMLSpanElement>(null);
  const before = useRef<number | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    const added = before.current !== null && pieces > before.current;
    before.current = pieces;
    if (!added || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    icon.current?.animate([{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(0.96)' }, { transform: 'scale(1)' }], { duration: 420, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  }, [hydrated, pieces]);

  return (
    <span ref={icon} aria-hidden className="relative grid place-items-center">
      <ShoppingBag className={cn('size-6', active && 'icon-strong text-primary')} />
      <CountBadge n={count} className="absolute -top-2 -right-3" />
    </span>
  );
}

/**
 * The dealer app's own floating dock (the staff dock and its destinations never appear here). Five tabs, Scan in the middle;
 * a team login has four while complaints are closed for its firm (044).
 */
export function DealerDock({ owner, complaints }: { owner: boolean; complaints: boolean }) {
  const pathname = usePathname();
  const fifth = owner ? TEAM : complaints ? COMPLAINTS : null;
  const tabs = fifth ? [...TABS, fifth] : TABS;
  const lines = useCartLines();
  const count = lines.length;
  // A tapped tab takes the highlight at once, before the server answers (the staff dock does the same).
  const [tapped, setTapped] = useState<string | null>(null);
  useEffect(() => setTapped(null), [pathname]);
  return (
    <nav aria-label="Main" className={cn('pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))]', DOCK_ASIDE)}>
      <ul className={cn('glass pointer-events-auto grid h-16 w-full max-w-lg rounded-gallery border border-line/70 p-1.5 shadow-float', fifth ? 'grid-cols-5' : 'grid-cols-4')}>
        {tabs.map((tab) => {
          const current = tab.href === '/dealer' ? pathname === tab.href : [tab.href, ...tab.also].some((h) => under(pathname, h));
          const active = tapped ? tapped === tab.href : current;
          return (
            <li key={tab.href} className="min-w-0">
              <Link
                href={tab.href}
                onClick={(e) => {
                  // A new tab or window leaves this page where it is.
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && !current) setTapped(tab.href);
                }}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'press-sm flex h-full flex-col items-center justify-center gap-1 rounded-[calc(var(--radius-gallery)-6px)] text-xs transition-colors',
                  active ? 'bg-primary/[0.09] font-semibold text-ink' : 'font-medium text-ink-2 hover:text-ink',
                )}
              >
                {tab.href === CART ? (
                  <CartIcon count={count} pieces={cartPieces(lines)} active={active} />
                ) : (
                  <tab.icon className={cn('size-6', active && 'icon-strong text-primary')} aria-hidden />
                )}
                <span className="max-w-full truncate">{tab.label}</span>
                {tab.href === CART && count ? <span className="sr-only">, {count === 1 ? '1 product' : `${count} products`}</span> : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
