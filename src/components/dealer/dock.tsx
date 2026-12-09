'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { House, LayoutGrid, ScanLine, User, Users } from 'lucide-react';
import { cn } from '@/lib/utils';

const TABS = [
  { href: '/dealer', label: 'Home', icon: House, also: [] as string[] },
  { href: '/dealer/catalogue', label: 'Catalogue', icon: LayoutGrid, also: ['/dealer/products', '/dealer/p'] },
  { href: '/dealer/scan', label: 'Scan', icon: ScanLine, also: [] },
  { href: '/dealer/team', label: 'Team', icon: Users, also: [], ownerOnly: true },
  { href: '/dealer/account', label: 'Account', icon: User, also: [] },
];

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** The dealer app's own floating dock (the staff dock and its destinations never appear here). */
export function DealerDock({ team }: { team: boolean }) {
  const pathname = usePathname();
  const tabs = TABS.filter((t) => team || !t.ownerOnly);
  // A tapped tab takes the highlight at once, before the server answers (the staff dock does the same).
  const [tapped, setTapped] = useState<string | null>(null);
  useEffect(() => setTapped(null), [pathname]);
  return (
    <nav aria-label="Main" className="pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))]">
      <ul className="glass pointer-events-auto grid h-16 w-full max-w-lg rounded-gallery border border-line/70 p-1.5 shadow-float" style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}>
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
                  'press-sm flex h-full flex-col items-center justify-center gap-1 rounded-[calc(var(--radius-gallery)-6px)] px-1 text-[11px] transition-colors',
                  active ? 'bg-primary/[0.09] font-semibold text-ink' : 'font-medium text-ink-2 hover:text-ink',
                )}
              >
                <tab.icon className={cn('size-5', active && 'text-primary')} strokeWidth={active ? 2 : 1.6} aria-hidden />
                <span className="max-w-full truncate">{tab.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
