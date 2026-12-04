import { can } from '@/lib/auth/roles';
import { MEDIA_ACCESS, canAccess, canManageTeam, type Permission } from '@/lib/auth/permissions';
import type { SessionProfile } from '@/lib/types';

export type IconKey = 'home' | 'catalogue' | 'scan' | 'claims' | 'admin' | 'products' | 'import' | 'qr' | 'staff' | 'settings' | 'customers' | 'leads' | 'orders' | 'idcard';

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

type NavProfile = Pick<SessionProfile, 'role' | 'permissions'>;

const CUSTOMERS: NavItem = { href: '/customers', label: 'Customers', icon: 'customers', prefixes: ['/customers'] };
const ORDERS: NavItem = { href: '/orders', label: 'Orders', icon: 'orders', prefixes: ['/orders'] };
const CLAIMS: NavItem = { href: '/claims', label: 'Claims', icon: 'claims', prefixes: ['/claims'] };
const STAFF_MEDIA: NavItem = { href: '/admin/staff-media', label: 'Staff photos & IDs', icon: 'idcard', prefixes: ['/admin/staff-media'] };
const TEAM: NavItem = { href: '/team', label: 'Team', icon: 'staff', prefixes: ['/team'] };
/** A catalogue editor's way into the product pages (bottom bar); the owner reaches them through the Admin tab. */
const PRODUCTS_EDITOR: NavItem = { href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products', '/admin/qr-studio'] };

/**
 * The few places staff go all day (five tabs at most so labels stay readable at 375px), from the person's effective
 * permissions. Customers and Orders need their flags, which warehouse / production can never hold, so they never see them.
 */
export function primaryNav(profile: NavProfile): NavItem[] {
  const items: NavItem[] = [{ href: '/', label: 'Home', icon: 'home', exact: true }];
  if (can(profile, 'catalogue')) items.push({ href: '/catalogue', label: 'Catalogue', icon: 'catalogue', prefixes: ['/catalogue', '/products', '/p/'] });
  if (can(profile, 'scan')) items.push({ href: '/scan', label: 'Scan', icon: 'scan', prefixes: ['/scan'] });
  if (profile.role === 'super_admin') {
    items.push(ORDERS, { href: '/admin/products', label: 'Admin', icon: 'admin', prefixes: ['/admin'] });
    return items;
  }
  // Up to two flag-driven tabs, most-used first. Products (manage_products) comes after the selling tabs: a sales person who also
  // edits the catalogue keeps Customers and Orders on the bar, a pure catalogue editor gets Products.
  const extra = [
    can(profile, 'team') ? TEAM : null,
    can(profile, 'customers') ? CUSTOMERS : null,
    can(profile, 'orders') ? ORDERS : null,
    can(profile, 'manageMedia') ? PRODUCTS_EDITOR : null,
    can(profile, 'claims') ? CLAIMS : null,
  ];
  items.push(...extra.filter((i): i is NavItem => !!i).slice(0, 5 - items.length));
  return items;
}

/** Desktop sidebar only: destinations that do not fit the five phone tabs. */
export function sideExtraNav(profile: NavProfile): NavItem[] {
  const shown = new Set(primaryNav(profile).map((i) => i.href));
  const candidates: NavItem[] = [];
  if (profile.role === 'super_admin') candidates.push(CUSTOMERS); // the owner manages people from /admin/employees
  else {
    if (can(profile, 'team')) candidates.push(TEAM);
    if (can(profile, 'customers')) candidates.push(CUSTOMERS);
    if (can(profile, 'orders')) candidates.push(ORDERS);
    if (can(profile, 'claims')) candidates.push(CLAIMS);
  }
  return candidates.filter((i) => !shown.has(i.href));
}

/**
 * Management pages, listed in the desktop sidebar. The owner gets all of them; a catalogue editor (manage_products) only
 * Products (with bulk import and Home banners inside) and QR stickers; marketing (manage_media) only Products. Both get Staff photos & IDs. Never an owner page.
 */
export function manageNav(profile: NavProfile): NavItem[] {
  if (profile.role !== 'super_admin') {
    if (!can(profile, 'manageMedia')) return [];
    const items: NavItem[] = [{ href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products'] }];
    items.push(STAFF_MEDIA);
    if (can(profile, 'qrStudio')) items.push({ href: '/admin/qr-studio', label: 'QR stickers', icon: 'qr', prefixes: ['/admin/qr-studio'] });
    return items;
  }
  return [
    { href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products'], exclude: ['/admin/products/import'] },
    { href: '/admin/products/import', label: 'Bulk import', icon: 'import', prefixes: ['/admin/products/import'] },
    { href: '/admin/leads', label: 'Expo leads', icon: 'leads', prefixes: ['/admin/leads'] },
    { href: '/admin/claims', label: 'Claims', icon: 'claims', prefixes: ['/admin/claims', '/claims'] },
    { href: '/admin/qr-studio', label: 'QR stickers', icon: 'qr', prefixes: ['/admin/qr-studio'] },
    { href: '/admin/employees', label: 'Staff', icon: 'staff', prefixes: ['/admin/employees'] },
    STAFF_MEDIA,
    { href: '/admin/settings', label: 'Settings', icon: 'settings', prefixes: ['/admin/settings'] },
  ];
}

/**
 * Where a destination already sits in the shell: 'bar' = the bottom bar on phones and tablets AND the sidebar (every viewport),
 * 'side' = the sidebar only (1024px+), null = nowhere. In-page shortcuts use it so no screen shows the same link twice.
 */
export function navPlacement(profile: NavProfile, href: string): 'bar' | 'side' | null {
  if (primaryNav(profile).some((i) => i.href === href)) return 'bar';
  if ([...sideExtraNav(profile), ...manageNav(profile)].some((i) => i.href === href)) return 'side';
  return null;
}

/** Class for an in-page shortcut to a destination: null = leave it out (the bar has it), 'lg:hidden' = only until the sidebar appears. */
export function shortcutClass(placement: ReturnType<typeof navPlacement>): string | null {
  return placement === 'bar' ? null : placement === 'side' ? 'lg:hidden' : '';
}

export function isActive(item: NavItem, pathname: string): boolean {
  if (item.exclude?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  if (item.exact) return pathname === item.href;
  return (item.prefixes ?? [item.href]).some((p) => pathname === p || pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}

/**
 * What each destination needs. Mirrors the page guards exactly (requirePermission / requireRole in each page, and ROLE_GATES in
 * src/middleware.ts): change them together. Used to decide whether an in-page link is shown at all, never as the security check.
 */
export const ROUTE_PERMISSION: { prefix: string; need: Permission | readonly Permission[] | 'owner' | 'team' }[] = [
  { prefix: '/catalogue', need: 'view_catalogue' },
  { prefix: '/products', need: 'view_catalogue' },
  { prefix: '/p', need: 'view_catalogue' },
  { prefix: '/scan', need: 'view_catalogue' },
  { prefix: '/customers', need: 'manage_customers' },
  { prefix: '/orders', need: ['create_orders', 'verify_stock'] },
  { prefix: '/claims', need: 'log_claims' },
  { prefix: '/admin/products/new', need: 'manage_products' },
  { prefix: '/admin/products/import', need: 'manage_products' },
  { prefix: '/admin/products', need: MEDIA_ACCESS },
  { prefix: '/admin/qr-studio', need: 'manage_products' },
  { prefix: '/admin/staff-media', need: MEDIA_ACCESS },
  { prefix: '/admin', need: 'owner' },
  { prefix: '/team', need: 'team' },
];

/** Whether this person would get the page rather than a "denied" redirect. Longest prefix wins; unlisted paths (/, /account) are open. */
export function canOpen(profile: NavProfile, href: string): boolean {
  const path = href.split(/[?#]/)[0];
  const rule = ROUTE_PERMISSION.filter((r) => path === r.prefix || path.startsWith(`${r.prefix}/`)).sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (!rule) return true;
  if (rule.need === 'owner') return profile.role === 'super_admin';
  if (rule.need === 'team') return canManageTeam(profile);
  return canAccess(profile, rule.need);
}
