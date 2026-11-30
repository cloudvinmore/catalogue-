import type { UserRole } from '@/lib/types';

export type IconKey = 'home' | 'catalogue' | 'scan' | 'claims' | 'admin' | 'products' | 'import' | 'qr' | 'staff' | 'settings' | 'customers' | 'leads' | 'orders';

export type NavItem = {
  href: string;
  label: string;
  icon: IconKey;
  /** Active when the path equals href (exact) or starts with one of these prefixes. */
  exact?: boolean;
  prefixes?: string[];
  exclude?: string[];
  /** Small count shown on the item (e.g. items in the active customer's draft). */
  badge?: number;
};

/**
 * The few places staff go all day (five tabs at most so labels stay readable at 375px).
 * Customers and Orders are for sales and the owner only: warehouse never sees them, in any nav.
 */
export function primaryNav(role: UserRole): NavItem[] {
  const items: NavItem[] = [
    { href: '/', label: 'Home', icon: 'home', exact: true },
    { href: '/catalogue', label: 'Catalogue', icon: 'catalogue', prefixes: ['/catalogue', '/products', '/p/'] },
    { href: '/scan', label: 'Scan', icon: 'scan', prefixes: ['/scan'] },
  ];
  const orders: NavItem = { href: '/orders', label: 'Orders', icon: 'orders', prefixes: ['/orders'] };
  if (role === 'super_admin') {
    items.push(orders, { href: '/admin/products', label: 'Admin', icon: 'admin', prefixes: ['/admin'] });
  } else if (role === 'sales_staff') {
    items.push({ href: '/customers', label: 'Customers', icon: 'customers', prefixes: ['/customers'] }, orders);
  } else {
    items.push({ href: '/claims', label: 'Claims', icon: 'claims', prefixes: ['/claims'] });
  }
  return items;
}

/** Desktop sidebar only: destinations that do not fit the five phone tabs. */
export function sideExtraNav(role: UserRole): NavItem[] {
  if (role === 'sales_staff') return [{ href: '/claims', label: 'Claims', icon: 'claims', prefixes: ['/claims'] }];
  if (role === 'super_admin') return [{ href: '/customers', label: 'Customers', icon: 'customers', prefixes: ['/customers'] }];
  return [];
}

/** Super admin management pages, listed in the desktop sidebar. */
export function manageNav(role: UserRole): NavItem[] {
  if (role !== 'super_admin') return [];
  return [
    { href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products'], exclude: ['/admin/products/import'] },
    { href: '/admin/products/import', label: 'Bulk import', icon: 'import', prefixes: ['/admin/products/import'] },
    { href: '/admin/leads', label: 'Expo leads', icon: 'leads', prefixes: ['/admin/leads'] },
    { href: '/admin/claims', label: 'Claims', icon: 'claims', prefixes: ['/admin/claims', '/claims'] },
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
