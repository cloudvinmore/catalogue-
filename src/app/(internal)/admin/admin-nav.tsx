'use client';

import Link from '@/components/app-link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const OWNER_LINKS = [
  { href: '/admin/scoreboard', label: 'Scoreboard & Audit', exact: false },
  { href: '/pending', label: 'Pending', exact: false },
  { href: '/admin/products', label: 'Products', exact: false },
  { href: '/admin/products/import', label: 'Bulk import / update', exact: true },
  { href: '/admin/products/banners', label: 'Home banners', exact: false },
  { href: '/admin/qr-studio', label: 'QR stickers', exact: false },
  { href: '/admin/leads', label: 'Expo leads', exact: false },
  { href: '/admin/employees', label: 'Staff', exact: false },
  { href: '/admin/staff-media', label: 'Staff photos & IDs', exact: false },
  { href: '/admin/dealers', label: 'Dealers', exact: false },
  { href: '/admin/devices', label: 'Devices', exact: false },
  { href: '/admin/settings', label: 'Settings', exact: false },
];

/** A catalogue editor or Graphics sees only the pages they may open (bulk import is reached from Products). */
const EDITOR_LINKS = [
  { href: '/pending', label: 'Pending', exact: false },
  { href: '/admin/products', label: 'Products', exact: false },
  { href: '/admin/products/banners', label: 'Home banners', exact: false },
  { href: '/admin/qr-studio', label: 'QR stickers', exact: false },
  { href: '/admin/staff-media', label: 'Staff photos & IDs', exact: false },
  { href: '/admin/dealers', label: 'Dealers', exact: false },
];

/** Tab strip between admin pages, on every screen size (the top bar's Manage menu lists the same pages). */
export function AdminNav({ owner, qr, staffPhotos, pending, media, dealers }: { owner: boolean; qr: boolean; staffPhotos: boolean; pending: boolean; media: boolean; dealers: boolean }) {
  const pathname = usePathname();
  const links = (owner ? OWNER_LINKS : EDITOR_LINKS).filter(
    (l) => (qr || l.href !== '/admin/qr-studio') && (staffPhotos || l.href !== '/admin/staff-media') && (pending || l.href !== '/pending') && (media || !l.href.startsWith('/admin/products')) && (dealers || l.href !== '/admin/dealers'),
  );
  // "Products" gives way to the tabs that live under its path.
  const inOwnTab = pathname.startsWith('/admin/products/banners') || (owner && pathname.startsWith('/admin/products/import'));
  const active = (href: string, exact: boolean) =>
    exact ? pathname === href : href === '/admin/products' && inOwnTab ? false : pathname === href || pathname.startsWith(href + '/');

  return (
    <nav aria-label="Admin" className="-mx-4 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] md:mx-0 md:px-0">
      <ul className="flex min-w-max gap-2">
        {links.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              aria-current={active(l.href, l.exact) ? 'page' : undefined}
              className={cn(
                'press hit-44 flex h-10 items-center rounded-full border px-4 text-sm font-medium',
                active(l.href, l.exact) ? 'border-primary bg-primary text-on-primary' : 'border-line bg-surface text-muted hover:border-line-strong hover:text-ink',
              )}
            >
              {l.label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
