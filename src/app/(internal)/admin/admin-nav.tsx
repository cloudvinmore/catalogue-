'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const links = [
  { href: '/admin/products', label: 'Products', exact: false },
  { href: '/admin/products/import', label: 'Bulk import', exact: true },
  { href: '/admin/qr-studio', label: 'QR stickers', exact: false },
  { href: '/admin/claims', label: 'Claims', exact: false },
  { href: '/admin/employees', label: 'Staff', exact: false },
  { href: '/admin/settings', label: 'Settings', exact: false },
];

export function AdminNav() {
  const pathname = usePathname();
  const active = (href: string, exact: boolean) =>
    exact ? pathname === href : pathname === href || (pathname.startsWith(href + '/') && !pathname.startsWith('/admin/products/import'));

  return (
    <nav aria-label="Admin" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none]">
      <ul className="flex min-w-max gap-1 border-b border-line">
        {links.map((l) => (
          <li key={l.href}>
            <Link
              href={l.href}
              aria-current={active(l.href, l.exact) ? 'page' : undefined}
              className={cn(
                'block border-b-2 border-transparent px-3 py-2 text-sm font-medium text-muted hover:text-ink',
                active(l.href, l.exact) && 'border-accent-strong text-ink',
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
