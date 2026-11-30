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
    <span className={cn('inline-flex min-w-5 items-center justify-center rounded-full bg-ink px-1.5 text-[11px] leading-5 font-semibold text-white', className)} aria-label={`${n} in draft`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

/** Fixed bottom bar for phones and tablets. Scan is the one filled, primary destination. */
export function BottomNav({ items }: { items: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/92 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      <ul className="mx-auto grid max-w-lg" style={{ gridTemplateColumns: `repeat(${items.length}, minmax(0, 1fr))` }}>
        {items.map((item) => {
          const Icon = ICONS[item.icon];
          const active = isActive(item, pathname);
          const primary = item.icon === 'scan';
          return (
            <li key={item.href}>
              <Link
                href={item.href}
                aria-current={active ? 'page' : undefined}
                className={cn('flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium', active || primary ? 'text-ink' : 'text-muted')}
              >
                <span className={cn('relative flex h-8 w-12 items-center justify-center rounded-full transition-colors', primary ? 'bg-ink text-white' : active ? 'bg-ink/8' : '')}>
                  <Icon className="size-[22px]" strokeWidth={active || primary ? 2.2 : 1.8} />
                  <Badge n={item.badge} className="absolute -top-0.5 right-0 ring-2 ring-white" />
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
        'flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors',
        active ? 'bg-white text-ink shadow-[0_0_0_1px_var(--line)]' : 'text-muted hover:bg-ink/5 hover:text-ink',
      )}
    >
      <Icon className="size-[18px]" strokeWidth={active ? 2.2 : 1.8} />
      <span className="flex-1">{item.label}</span>
      <Badge n={item.badge} />
    </Link>
  );
}

/** Desktop sidebar links: the same destinations as the bottom bar, plus the admin pages. */
export function SideNav({ main, manage }: { main: NavItem[]; manage: NavItem[] }) {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-col gap-6">
      <ul className="flex flex-col gap-1">
        {main.map((item) => (
          <li key={item.href}>
            <SideLink item={item} pathname={pathname} />
          </li>
        ))}
      </ul>
      {manage.length ? (
        <div>
          <p className="mb-1.5 px-3 text-xs font-semibold text-muted">Manage</p>
          <ul className="flex flex-col gap-1">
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
