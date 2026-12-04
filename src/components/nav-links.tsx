'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { IdCard, Boxes, ClipboardList, Contact, ArrowRightFromLine, FileUp, House, LayoutGrid, QrCode, ScanLine, Settings, ShieldCheck, TriangleAlert, Users } from 'lucide-react';
import { m } from 'motion/react';
import { GLIDE } from '@/components/motion/presets';
import { isActive, type IconKey, type NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';

const ICONS: Record<IconKey, typeof House> = {
  home: House,
  catalogue: LayoutGrid,
  scan: ScanLine,
  claims: TriangleAlert,
  admin: ShieldCheck,
  products: Boxes,
  import: FileUp,
  qr: QrCode,
  staff: Users,
  settings: Settings,
  idcard: IdCard,
  customers: Contact,
  leads: ArrowRightFromLine,
  orders: ClipboardList,
};

function Badge({ n, className }: { n?: number; className?: string }) {
  if (!n) return null;
  return (
    <span className={cn('inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-[11px] leading-5 font-semibold text-on-primary tabular-nums', className)} aria-label={`${n} in draft`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

/**
 * Floating glass dock for phones and tablets: inset from the screen edges, thin icons, crisp 11px labels, and a soft
 * palette-tinted capsule that glides behind the active tab (shared layoutId; the dock lives in the layout, so it survives
 * navigation). The gaps beside the dock let taps through to the page. Page bodies keep their bottom padding so the dock never
 * covers a primary action (layout `main` pb + `pb-24` on long pages).
 */
export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="pointer-events-none fixed inset-x-0 bottom-0 z-30 px-3 pb-[calc(0.5rem+env(safe-area-inset-bottom))] lg:hidden">
      <ul
        className="glass pointer-events-auto mx-auto grid h-16 max-w-lg rounded-gallery border border-line/70 p-1.5 shadow-float transition-colors duration-300"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(item, pathname);
          return (
            <li key={item.href} className="min-w-0">
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'press-sm relative isolate flex h-full flex-col items-center justify-center gap-1 rounded-[calc(var(--radius-gallery)-6px)] px-1 text-[11px] transition-colors',
                  active ? 'font-semibold text-ink' : 'font-medium text-ink-2 hover:text-ink',
                )}
              >
                {active ? <m.span layoutId="nav-bar-indicator" transition={GLIDE} className="absolute inset-0 -z-10 rounded-[calc(var(--radius-gallery)-6px)] bg-primary/[0.09] shadow-sheen" aria-hidden /> : null}
                <span className="relative flex items-center justify-center">
                  {/* Active: the palette colour on the icon, ink on the label (terracotta text would dip under 4.5:1 over dark content). */}
                  <Icon className={cn('size-5', active && 'text-primary')} strokeWidth={active ? 2 : 1.6} />
                  <Badge n={item.badge} className="absolute -top-1.5 -right-3 ring-2 ring-surface" />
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

function SideLink({ item, pathname }: { item: NavItem; pathname: string }) {
  const Icon = ICONS[item.icon];
  const active = isActive(item, pathname);
  return (
    <Link
      href={item.href}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'group relative isolate flex min-h-11 items-center gap-3 rounded-full px-3.5 text-[14px] transition-colors duration-200',
        active ? 'font-semibold text-ink' : 'font-medium text-muted hover:bg-tint/60 hover:text-ink',
      )}
    >
      {active ? <m.span layoutId="nav-side-indicator" transition={GLIDE} className="absolute inset-0 -z-10 rounded-full bg-tint" aria-hidden /> : null}
      <Icon className={cn('size-[18px]', active ? 'text-primary' : '')} strokeWidth={active ? 2 : 1.6} />
      <span className="flex-1">{item.label}</span>
      <Badge n={item.badge} />
    </Link>
  );
}

/** Desktop sidebar links: the same destinations as the bottom bar, plus the admin pages under a quiet group label. */
export function SideNav({ main, manage }: { main: NavItem[]; manage: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-7">
      <ul className="flex flex-col gap-0.5">
        {main.map((item) => (
          <li key={item.href}>
            <SideLink item={item} pathname={pathname} />
          </li>
        ))}
      </ul>
      {manage.length ? (
        <div>
          <p className="micro mb-2 px-3.5 text-muted">Manage</p>
          <ul className="flex flex-col gap-0.5">
            {manage.map((item) => (
              <li key={item.href}>
                <SideLink item={item} pathname={pathname} />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </nav>
  );
}
