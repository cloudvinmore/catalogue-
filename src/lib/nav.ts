import type { UserRole } from '@/lib/types';

export type IconKey = 'home' | 'catalogue' | 'scan' | 'claims' | 'admin' | 'products' | 'import' | 'qr' | 'staff' | 'settings';

export type NavItem = {
  href: string;
  label: string;
  icon: IconKey;
  /** Active when the path equals href (exact) or starts with one of these prefixes. */
  exact?: boolean;
  prefixes?: string[];
  exclude?: string[];
};

/** The few places staff go all day. Role-aware: admin swaps "Claims" for the review queue and gets "Admin". */
export function primaryNav(role: UserRole): NavItem[] {
  const items: NavItem[] = [
    { href: '/', label: 'Home', icon: 'home', exact: true },
    { href: '/catalogue', label: 'Catalogue', icon: 'catalogue', prefixes: ['/catalogue', '/products', '/p/'] },
    { href: '/scan', label: 'Scan', icon: 'scan', prefixes: ['/scan'] },
  ];
  if (role === 'super_admin') {
    items.push({ href: '/admin/claims', label: 'Claims', icon: 'claims', prefixes: ['/admin/claims', '/claims'] });
    items.push({ href: '/admin/products', label: 'Admin', icon: 'admin', prefixes: ['/admin'], exclude: ['/admin/claims'] });
  } else {
    items.push({ href: '/claims', label: 'Claims', icon: 'claims', prefixes: ['/claims'] });
  }
  return items;
}

/** Super admin management pages, listed in the desktop sidebar. */
export function manageNav(role: UserRole): NavItem[] {
  if (role !== 'super_admin') return [];
  return [
    { href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products'], exclude: ['/admin/products/import'] },
    { href: '/admin/products/import', label: 'Bulk import', icon: 'import', prefixes: ['/admin/products/import'] },
    { href: '/admin/qr-studio', label: 'QR stickers', icon: 'qr', prefixes: ['/admin/qr-studio'] },
    { href: '/admin/employees', label: 'Staff', icon: 'staff', prefixes: ['/admin/employees'] },
    { href: '/admin/settings', label: 'Settings', icon: 'settings', prefixes: ['/admin/settings'] },
  ];
}

export function isActive(item: NavItem, pathname: string): boolean {
  if (item.exclude?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  if (item.exact) return pathname === item.href;
  return (item.prefixes ?? [item.href]).some((p) => pathname === p || pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}
