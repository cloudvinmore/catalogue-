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
 * Edge-to-edge bottom tab bar for phones and tablets: thin icons, crisp 11px label, and a gold indicator that glides to the
 * active tab (shared layoutId; the bar lives in the layout, so it survives navigation).
 */
export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md transition-colors duration-300 lg:hidden">
      <ul
        className="mx-auto grid h-16 max-w-lg"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(item, pathname);
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex h-full flex-col items-center justify-center gap-1 text-[11px] transition-colors',
                  active ? 'font-semibold text-primary' : 'font-medium text-muted hover:text-ink',
                )}
              >
                {active ? <m.span layoutId="nav-bar-indicator" transition={GLIDE} className="absolute top-0 h-[2.5px] w-7 rounded-full bg-gold" aria-hidden /> : null}
                <span className="relative flex items-center justify-center">
                  <Icon className="size-5" strokeWidth={active ? 2 : 1.6} />
                  <Badge n={item.badge} className="absolute -top-1.5 -right-3 ring-2 ring-surface" />
                </span>
                <span className="truncate">{item.label}</span>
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
