'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Boxes, ClipboardList, Contact, Download, FileSpreadsheet, House, LayoutGrid, QrCode, ScanLine, Settings, ShieldCheck, TriangleAlert, Users } from 'lucide-react';
import { isActive, type IconKey, type NavItem } from '@/lib/nav';
import { cn } from '@/lib/utils';

const ICONS: Record<IconKey, typeof House> = {
  home: House,
  catalogue: LayoutGrid,
  scan: ScanLine,
  claims: TriangleAlert,
  admin: ShieldCheck,
  products: Boxes,
  import: FileSpreadsheet,
  qr: QrCode,
  staff: Users,
  settings: Settings,
  customers: Contact,
  leads: Download,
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
 * Floating tab bar for phones and tablets: a frosted pill that sits above the home indicator, five tabs at most.
 * Scan is the one filled, primary destination; the current tab gets a tinted pill behind its icon.
 */
export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-3 pb-[calc(0.625rem+env(safe-area-inset-bottom))] lg:hidden">
      <ul
        className="pointer-events-auto mx-auto grid max-w-md rounded-[26px] border border-line/80 bg-surface/88 p-1 shadow-float backdrop-blur-xl backdrop-saturate-150"
        style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}
      >
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(item, pathname);
          const primary = item.icon === 'scan';
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'flex h-[58px] flex-col items-center justify-center gap-[3px] rounded-[22px] text-[10.5px] font-semibold tracking-[0.01em] transition-colors duration-200',
                  active ? 'text-primary' : primary ? 'text-ink' : 'text-muted hover:text-ink',
                )}
              >
                <span
                  className={cn(
                    'relative flex h-8 w-12 items-center justify-center rounded-full transition-colors duration-200',
                    primary ? 'bg-primary text-on-primary' : active ? 'bg-primary/10' : '',
                  )}
                >
                  <Icon className="size-[21px]" strokeWidth={active || primary ? 2 : 1.6} />
                  <Badge n={item.badge} className="absolute -top-1 -right-0.5 ring-2 ring-surface" />
                </span>
                {item.label}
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
        'group flex items-center gap-3 rounded-full px-3.5 py-2.5 text-[14px] font-medium transition-colors duration-200',
        active ? 'bg-surface text-ink shadow-[0_0_0_1px_var(--line)]' : 'text-muted hover:bg-ink/[0.04] hover:text-ink',
      )}
    >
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
