'use client';

import { useEffect, useState } from 'react';
import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { Armchair, ChartNoAxesColumn, ClipboardList, Contact, FileUp, Heart, House, IdCard, Images, Inbox, ListChecks, MessageSquareWarning, Package, Palette, QrCode, ScanLine, Settings, ShieldCheck, Smartphone, Store, Tag, UserPlus, UserRound, Users } from 'lucide-react';
import { m } from 'motion/react';
import { CountBadge } from '@/components/count-badge';
import { GLIDE } from '@/components/motion/presets';
import { usePendingTotal } from '@/components/pending-count';
import { isActive, type IconKey, type NavItem } from '@/lib/nav';
import { DOCK_ASIDE } from '@/components/ui/task-bar';
import { cn } from '@/lib/utils';

const ICONS: Record<IconKey, typeof House> = {
  home: House,
  catalogue: Armchair,
  promotions: Tag,
  scan: ScanLine,
  admin: ShieldCheck,
  products: Package,
  import: FileUp,
  qr: QrCode,
  staff: Users,
  settings: Settings,
  idcard: IdCard,
  customers: Contact,
  leads: UserPlus,
  orders: ClipboardList,
  pending: Inbox,
  banners: Images,
  scoreboard: ChartNoAxesColumn,
  shades: Palette,
  devices: Smartphone,
  dealers: Store,
  complaints: MessageSquareWarning,
  jobs: ListChecks,
  account: UserRound,
  demand: Heart,
};

/** The nav icon for a destination (the dock, the Workspace dialog, /admin). */
export function NavIcon({ icon, className }: { icon: IconKey; className?: string }) {
  const Icon = ICONS[icon];
  return <Icon className={className} aria-hidden />;
}

/**
 * Dock tabs whose empty skeleton is fetched ahead, so a tap shows it at once. `auto` stops at the route's `loading.tsx`: no page
 * code runs, and no database is read, because these routes have no layout of their own and no permission read in middleware.
 * Everything under /admin, /team, /demand and /complaints stays fetched on tap (`app-link.tsx`).
 */
const SKELETON_AHEAD = new Set(['/customers', '/orders', '/pending']);

/** Outline-only glyphs: filling their open strokes would draw wedges. The active one gets the heavier line alone. */
const LINE_ONLY = new Set<IconKey>(['scan', 'qr', 'jobs', 'scoreboard']);

function Badge({ n, className }: { n?: number; className?: string }) {
  if (!n) return null;
  return (
    <span className={cn('inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-on-primary tabular-nums', className)} aria-label={`${n} in draft`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

/**
 * The floating glass dock, on every screen size (there is no sidebar). Phones and tablets: inset from the screen edges, five equal
 * tabs. From 1024px: a centred, auto-width pill 20px above the bottom edge, like a desktop dock; hovering a tab lifts and enlarges
 * its icon. A soft palette-tinted capsule glides behind the active tab (shared layoutId; the dock lives in the layout, so it
 * survives navigation). The gaps beside the dock let clicks through to the page; `main` keeps bottom padding so the dock never
 * covers a page action. Everything else is in the top-bar Workspace button; Settings holds the Digital ID card and Sign out.
 * A tapped tab takes the highlight at once, before the server answers. It steps aside on a task screen, which pins its own action
 * bar to the same edge (`components/ui/task-bar.tsx`): never two bars stacked.
 */
export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  const waiting = usePendingTotal();
  const [tapped, setTapped] = useState<string | null>(null);
  // The address has caught up (or went elsewhere): the real page decides the highlight again.
  useEffect(() => setTapped(null), [pathname]);
  return (
    <nav aria-label="Main" className={cn('pointer-events-none fixed inset-x-0 bottom-0 z-30 flex justify-center px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:pb-5', DOCK_ASIDE)}>
      <ul
        // 28px outside, 6px of padding on every side, 22px inside: the two curves share one centre.
        className="glass pointer-events-auto grid h-16 w-full max-w-lg rounded-gallery border border-line/70 p-1.5 shadow-float transition-colors duration-300 lg:flex lg:h-[4.5rem] lg:w-auto lg:max-w-none lg:gap-1"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          const current = isActive(item, pathname);
          const active = tapped ? tapped === item.href : current;
          return (
            <li key={item.href} className="min-w-0 lg:w-[5.75rem]">
              <Link
                href={item.href}
                prefetch={SKELETON_AHEAD.has(item.href) ? 'auto' : undefined}
                onClick={(e) => {
                  // A new tab or window leaves this page where it is.
                  if (!e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && pathname !== item.href) setTapped(item.href);
                }}
                aria-current={current ? 'page' : undefined}
                className={cn(
                  'press-sm group relative isolate flex h-full flex-col items-center justify-center gap-1 rounded-[calc(var(--radius-gallery)-6px)] px-0.5 text-xs transition-colors',
                  active ? 'font-bold text-ink' : 'font-medium text-ink-2 hover:text-ink',
                )}
              >
                {active ? <m.span layoutId="nav-bar-indicator" transition={GLIDE} className="absolute inset-0 -z-10 rounded-[calc(var(--radius-gallery)-6px)] bg-primary/[0.11] shadow-sheen" aria-hidden /> : null}
                {/* Desktop hover: the icon rises 4px and grows 12% (transform only; off under reduced motion). */}
                <span className="relative flex items-center justify-center transition-transform duration-300 ease-[var(--ease-arch)] lg:group-hover:-translate-y-1 lg:group-hover:scale-[1.12] motion-reduce:transition-none motion-reduce:lg:group-hover:translate-y-0 motion-reduce:lg:group-hover:scale-100">
                  {/* Active: the palette colour on the icon, softly filled with a heavier line; ink on the label (terracotta text would dip under 4.5:1 over dark content). */}
                  <Icon className={cn('size-6', active && 'icon-strong text-primary', active && !LINE_ONLY.has(item.icon) && 'fill-primary/20')} />
                  {item.icon === 'pending' ? (
                    <span className="absolute -top-1.5 -right-3 flex">
                      <CountBadge n={waiting} className="ring-2 ring-surface" />
                      {waiting ? <span className="sr-only"> waiting</span> : null}
                    </span>
                  ) : (
                    <Badge n={item.badge} className="absolute -top-1.5 -right-3 ring-2 ring-surface" />
                  )}
                </span>
                <span className="max-w-full truncate">{item.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
