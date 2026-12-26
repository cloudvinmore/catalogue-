import { can } from '@/lib/auth/roles';
import { canRequestAiAccess } from '@/lib/mcp/access';
import { OPS_DUTIES, MEDIA_ACCESS, canAccess, isPickupOnly, canApproveDealers, canManagePromotions, canManageStaffPhotos, canManageTeam, isDigitalMarketing, isGraphics, isOpsDriver, isOpsStaff, isShowroomClosed, ownDealersOnly, pendingTabs, type Permission } from '@/lib/auth/permissions';
import type { SessionProfile } from '@/lib/types';
import { tempMarketingMediaNav } from '@/lib/temp-marketing-media/access'; // TEMP_MARKETING_MEDIA

export type IconKey = 'home' | 'shades' | 'catalogue' | 'promotions' | 'scan' | 'admin' | 'products' | 'import' | 'qr' | 'staff' | 'settings' | 'customers' | 'leads' | 'orders' | 'idcard' | 'pending' | 'banners' | 'scoreboard' | 'devices' | 'dealers' | 'complaints' | 'jobs' | 'account' | 'demand';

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

type NavProfile = Pick<SessionProfile, 'role' | 'department' | 'permissions' | 'dealerSelfApproval'>;

const HOME: NavItem = { href: '/', label: 'Home', icon: 'home', exact: true };
const PENDING: NavItem = { href: '/pending', label: 'Pending', icon: 'pending', prefixes: ['/pending'] };
const CATALOGUE: NavItem = { href: '/catalogue', label: 'Catalogue', icon: 'catalogue', prefixes: ['/catalogue', '/products', '/p/'] };
const PROMOTIONS: NavItem = { href: '/promotions', label: 'Promotions', icon: 'promotions', prefixes: ['/promotions'] };
const PROMO_ADMIN: NavItem = { href: '/admin/promotions', label: 'Promotions & stock', icon: 'promotions', prefixes: ['/admin/promotions'] };
const SCAN: NavItem = { href: '/scan', label: 'Scan', icon: 'scan', prefixes: ['/scan'] };
const CUSTOMERS: NavItem = { href: '/customers', label: 'Customers', icon: 'customers', prefixes: ['/customers'] };
const ORDERS: NavItem = { href: '/orders', label: 'Quotations', icon: 'orders', prefixes: ['/orders'] };
const STAFF_MEDIA: NavItem = { href: '/admin/staff-media', label: 'Staff photos & IDs', icon: 'account', prefixes: ['/admin/staff-media'] };
const DEALERS: NavItem = { href: '/admin/dealers', label: 'Dealers', icon: 'dealers', prefixes: ['/admin/dealers'] };
const PICKUP: NavItem = { href: '/pickup', label: 'Pickup', icon: 'scan', prefixes: ['/pickup'] };
const COMPLAINTS: NavItem = { href: '/complaints', label: 'Complaints', icon: 'complaints', prefixes: ['/complaints'] };
const TEAM: NavItem = { href: '/team', label: 'Team', icon: 'staff', prefixes: ['/team'] };
/** What dealers are saving (059): anyone who handles customers. The database narrows a salesperson to their own firms. */
const DEMAND: NavItem = { href: '/demand', label: 'Saved by dealers', icon: 'demand', prefixes: ['/demand'] };
/** INDFURN Team (045): their app opens on /ops, and Account is a dock tab. */
const OPS_HOME: NavItem = { href: '/ops', label: 'Home', icon: 'home', exact: true };
const OPS_JOBS: NavItem = { href: '/ops/jobs', label: 'Tasks', icon: 'jobs', prefixes: ['/ops/jobs'] };
const ACCOUNT: NavItem = { href: '/account', label: 'Settings', icon: 'settings', prefixes: ['/account'] };
/** A catalogue editor's way into the product pages (bottom bar); the owner reaches them through the Admin tab. */
const PRODUCTS_EDITOR: NavItem = { href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products', '/admin/qr-studio'] };
/** Graphics & Digital Marketing: their three jobs are dock tabs on every screen size. */
const GRAPHICS_JOBS: NavItem[] = [
  { href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products', '/admin/qr-studio'], exclude: ['/admin/products/banners'] },
  { href: '/admin/products/banners', label: 'Banners', icon: 'banners', prefixes: ['/admin/products/banners'] },
  { href: '/admin/staff-media', label: 'Staff IDs', icon: 'idcard', prefixes: ['/admin/staff-media'] },
];

/**
 * The few places staff go all day (five tabs at most so labels stay readable at 375px), from the person's effective
 * permissions. Customers and Orders need their flags, which Digital Marketing can never hold.
 * Graphics: Home, Pending, Products, Banners, Staff IDs. Anyone else with a Pending list (owner, managers, catalogue editors)
 * gets Pending as the second tab, and what no longer fits moves to the top-bar More menu.
 * Drivers: Pickups, Catalogue, Scan, Settings.
 * INDFURN Team: Home, Catalogue, Scan, Tasks, Account. With the catalogue switched off, Scan opens the pickup scanner for those
 * who handle return pickups and is left out for everyone else.
 */
export function primaryNav(profile: NavProfile): NavItem[] {
  if (isOpsStaff(profile)) {
    const pickup = can(profile, 'pickup');
    // A driver: the pickups given to them, the price-free catalogue, the scanner and their settings.
    if (pickup && isOpsDriver(profile)) return [{ ...PICKUP, label: 'Pickups', icon: 'jobs' }, ...(can(profile, 'catalogue') ? [CATALOGUE, SCAN] : []), ACCOUNT];
    // Production and Support hold no duty and handle no pickups: a Jobs tab there could never have a job in it.
    const jobs = pickup || OPS_DUTIES.some((duty) => profile.permissions[duty]) ? [OPS_JOBS] : [];
    return can(profile, 'catalogue') ? [OPS_HOME, CATALOGUE, { ...SCAN, prefixes: ['/scan', '/pickup'] }, ...jobs, ACCOUNT] : [OPS_HOME, ...(pickup ? [{ ...PICKUP, label: 'Scan' }] : []), ...jobs, ACCOUNT];
  }
  if (isGraphics(profile)) return [HOME, PENDING, ...GRAPHICS_JOBS];
  if (isPickupOnly(profile)) return [HOME];
  // A salesperson's own dealer approvals (043) do not move their selling tabs: the top bar and Home carry those.
  const pending = can(profile, 'pending') && !ownDealersOnly(profile);
  const items: NavItem[] = pending ? [HOME, PENDING] : [HOME];
  if (can(profile, 'catalogue')) items.push(CATALOGUE);
  if (profile.role === 'super_admin') {
    // The Admin tab opens the /admin hub, which lists every owner page in groups (no tab strip inside admin).
    items.push(ORDERS, { href: '/admin', label: 'Admin', icon: 'admin', prefixes: ['/admin'] });
    return items;
  }
  // The rest of the tabs, most-used first. Without a Pending tab, Scan keeps its place next to Catalogue. Products comes after
  // the selling tabs: a sales person who also edits the catalogue keeps Customers and Orders on the bar.
  const scan = can(profile, 'scan') ? SCAN : null;
  const extra = [
    pending ? null : scan,
    can(profile, 'team') ? TEAM : null,
    can(profile, 'customers') ? CUSTOMERS : null,
    can(profile, 'orders') ? ORDERS : null,
    pending ? scan : null,
    can(profile, 'manageMedia') ? PRODUCTS_EDITOR : null,
  ];
  items.push(...extra.filter((i): i is NavItem => !!i).slice(0, 5 - items.length));
  return items;
}

/** Destinations that do not fit the five dock tabs. Listed in the top-bar More menu, before `manageNav`. */
export function sideExtraNav(profile: NavProfile): NavItem[] {
  // A driver has the dock, and Promotions (price-free for them) behind More: nothing that sells or manages.
  if (isOpsDriver(profile) && can(profile, 'pickup')) return can(profile, 'catalogue') ? [PROMOTIONS] : [];
  const shown = new Set(primaryNav(profile).map((i) => i.href));
  const candidates: NavItem[] = [];
  if (can(profile, 'catalogue')) {
    candidates.push(CATALOGUE);
    candidates.push(PROMOTIONS);
  }
  if (can(profile, 'scan')) candidates.push(SCAN);
  if (profile.role === 'super_admin') {
    candidates.push(CUSTOMERS); // the owner manages people from /admin/employees
  } else {
    if (can(profile, 'team')) candidates.push(TEAM);
    if (can(profile, 'customers')) candidates.push(CUSTOMERS);
    if (can(profile, 'orders')) candidates.push(ORDERS);
    if (can(profile, 'customers')) candidates.push(DEMAND);
  }
  if (can(profile, 'complaints')) candidates.push(COMPLAINTS);
  return candidates.filter((i) => !shown.has(i.href));
}

/**
 * Management pages, listed in the top-bar More menu. A catalogue editor gets Products, QR stickers and
 * Staff photos; a manager who handles customers also Dealers. Graphics need no menu: their pages are dock tabs (plus the temporary
 * media tracker). The owner gets none here: the dock's Admin tab opens the /admin hub, which lists every owner page
 * (`ADMIN_HUB` below), so the list would only repeat it. Never an owner page for anyone else.
 */
export function manageNav(profile: NavProfile): NavItem[] {
  if (profile.role === 'super_admin') return [];
  if (isGraphics(profile)) return tempMarketingMediaNav(profile); // TEMP_MARKETING_MEDIA
  const items: NavItem[] = [];
  if (can(profile, 'manageMedia')) {
    items.push({ href: '/admin/products', label: 'Products', icon: 'products', prefixes: ['/admin/products'] });
    if (canManagePromotions(profile)) items.push(PROMO_ADMIN);
    if (can(profile, 'qrStudio')) items.push({ href: '/admin/qr-studio', label: 'QR stickers', icon: 'qr', prefixes: ['/admin/qr-studio'] });
    if (can(profile, 'staffPhotos')) items.push(STAFF_MEDIA);
  }
  // A manager who handles customers approves dealers, with or without media rights.
  if (can(profile, 'dealers')) items.push(DEALERS);
  return items;
}

/** One row of the owner's /admin hub. `note` is the row's one line of what it is for, shown when there is no live figure. */
export type AdminHubItem = { href: string; label: string; icon: IconKey; note: string };

/**
 * The owner's /admin hub, in groups. The hub page is owner-only (middleware, `requireRole`), and each row is still filtered through
 * `canOpen`, so a row can never point at a page the person would be refused.
 */
export const ADMIN_HUB: { title: string; items: AdminHubItem[] }[] = [
  {
    title: 'Catalogue',
    items: [
      { href: '/admin/products', label: 'Products', icon: 'products', note: 'Edit products, photos, prices and stock' },
      { href: '/admin/promotions', label: 'Promotions & stock', icon: 'promotions', note: 'Clearance models, fixed stock and schedule' },
      { href: '/admin/products/import', label: 'Update from Excel', icon: 'import', note: 'Add or change many products at once' },
      { href: '/admin/products/shades', label: 'Made-to-order colours', icon: 'shades', note: 'Colours a customer can order' },
      { href: '/admin/products/banners', label: 'Home banners', icon: 'banners', note: 'Home screen photos and videos' },
      { href: '/admin/qr-studio', label: 'QR stickers', icon: 'qr', note: 'Product stickers and table cards' },
    ],
  },
  {
    title: 'People',
    items: [
      { href: '/admin/employees', label: 'Staff', icon: 'staff', note: 'Teams, access, passwords and ID cards' },
      { href: '/admin/cards', label: 'Permanent ID cards', icon: 'idcard', note: 'Pause, replace or print ID cards' },
      { href: '/admin/staff-media', label: 'Staff photos & IDs', icon: 'account', note: 'Portraits, card details, print exports and dealer logos' },
      { href: '/admin/dealers', label: 'Dealers', icon: 'dealers', note: 'Invite, approve and manage dealers' },
      { href: '/admin/devices', label: 'Devices', icon: 'devices', note: 'Device lock and shared showroom tablets' },
    ],
  },
  {
    title: 'Sales',
    items: [
      { href: '/demand', label: 'Saved by dealers', icon: 'demand', note: 'Products dealers saved in their app' },
      { href: '/admin/scoreboard', label: 'Sales performance', icon: 'scoreboard', note: 'Visits and quotations by person, and the dealer price log' },
      { href: '/admin/leads', label: 'Expo leads', icon: 'leads', note: 'Visitors saved at the expo, with export' },
    ],
  },
];

/** One grouped section inside the top-bar More dialog. */
export type WorkspaceGroupData = { title: string | null; items: { href: string; label: string; icon: IconKey; note?: string }[] };

/** One line of what each place is for, where the menu has room to say it. */
const NAV_NOTE: Record<string, string> = {
  ...Object.fromEntries(ADMIN_HUB.flatMap((g) => g.items.map((i) => [i.href, i.note]))),
  '/catalogue': 'Browse the furniture',
  '/promotions': 'Clearance models and live piece counts',
  '/scan': 'Read a product sticker with the camera',
  '/customers': 'Your customers and their follow-ups',
  '/orders': 'Drafts and quotations sent',
  '/team': 'Your team members and their access',
  '/complaints': 'Problems reported by dealers',
};

/**
 * Permitted More items, single source of truth for the top-bar 4-box button.
 * Owner sees the `ADMIN_HUB` groups (with `/promotions` folded into `Catalogue` and `Customers` folded into `Sales`).
 * Everyone else sees one flat list of their deduped `sideExtraNav` + `manageNav` items. Every single item passes
 * `canOpen` so a tile can never point at a refused route.
 */
export function workspaceGroups(profile: NavProfile): WorkspaceGroupData[] {
  const dedupe = <T extends { href: string }>(list: T[]) => list.filter((item, i, all) => all.findIndex((o) => o.href === item.href) === i);
  if (profile.role === 'super_admin') {
    const extra = sideExtraNav(profile).filter((i) => canOpen(profile, i.href));
    const listed = new Set(ADMIN_HUB.flatMap((g) => g.items.map((i) => i.href)));
    const remaining = extra.filter((i) => !listed.has(i.href));
    const catExtra = remaining.filter((i) => i.href === '/promotions');
    const salesExtra = remaining.filter((i) => i.href !== '/promotions');
    return ADMIN_HUB.map((group) => {
      const base = group.items.map(({ href, label, icon }) => ({ href, label, icon }));
      const extraForGroup = group.title === 'Catalogue' ? catExtra : group.title === 'Sales' ? salesExtra : [];
      const combined = extraForGroup.length ? [...extraForGroup.map(({ href, label, icon }) => ({ href, label, icon })), ...base] : base;
      const items = dedupe(combined).filter((i) => canOpen(profile, i.href));
      return { title: group.title, items };
    }).filter((g) => g.items.length > 0);
  }
  const items = dedupe([...sideExtraNav(profile), ...manageNav(profile)])
    .filter((i) => canOpen(profile, i.href))
    .map(({ href, label, icon }) => ({ href, label, icon, ...(NAV_NOTE[href] ? { note: NAV_NOTE[href] } : {}) }));
  return items.length ? [{ title: null, items }] : [];
}

/**
 * Where a destination already sits in the shell: 'bar' = the dock (every viewport), 'side' = only the top-bar More menu
 * (behind a tap), null = nowhere. In-page shortcuts are left out where the dock has the link, shown otherwise.
 */
export function navPlacement(profile: NavProfile, href: string): 'bar' | 'side' | null {
  if (primaryNav(profile).some((i) => i.href === href)) return 'bar';
  if ([...sideExtraNav(profile), ...manageNav(profile)].some((i) => i.href === href)) return 'side';
  return null;
}

/** Class for an in-page shortcut to a destination: null = leave it out (the dock has it), '' = show it (menu-only or nowhere). */
export function shortcutClass(placement: ReturnType<typeof navPlacement>): string | null {
  return placement === 'bar' ? null : '';
}

export function isActive(item: NavItem, pathname: string): boolean {
  if (item.exclude?.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return false;
  if (item.exact) return pathname === item.href;
  return (item.prefixes ?? [item.href]).some((p) => pathname === p || pathname.startsWith(p.endsWith('/') ? p : `${p}/`));
}

/** The Customers half of the unified search: null (products only) without manage_customers. Present mode never asks for it. */
export function searchRights(profile: SessionProfile): { canOpenOrders: boolean; canCreateOrders: boolean } | null {
  if (!canAccess(profile, 'manage_customers') || !canOpen(profile, '/customers')) return null;
  return { canOpenOrders: canOpen(profile, '/orders'), canCreateOrders: canAccess(profile, 'create_orders') };
}

/**
 * What each destination needs. Mirrors the page guards exactly (requirePermission / requireRole in each page, and ROLE_GATES in
 * src/middleware.ts): change them together. Used to decide whether an in-page link is shown at all, never as the security check.
 */
export const ROUTE_PERMISSION: { prefix: string; need: Permission | readonly Permission[] | 'owner' | 'team' | 'staff-photos' | 'pending' | 'dealers' | 'promotions-admin' | 'ops' | 'pickup' | 'ai' }[] = [
  { prefix: '/catalogue/lookbook', need: 'view_catalogue' },
  { prefix: '/catalogue', need: 'view_catalogue' },
  { prefix: '/promotions', need: 'view_catalogue' },
  { prefix: '/kiosk', need: 'view_catalogue' },
  { prefix: '/products', need: 'view_catalogue' },
  { prefix: '/p', need: 'view_catalogue' },
  { prefix: '/scan', need: 'view_catalogue' },
  { prefix: '/customers', need: 'manage_customers' },
  { prefix: '/orders', need: 'create_orders' },
  { prefix: '/complaints', need: 'manage_customers' },
  { prefix: '/demand', need: 'manage_customers' },
  { prefix: '/admin/promotions', need: 'promotions-admin' },
  { prefix: '/admin/products/import', need: MEDIA_ACCESS },
  { prefix: '/admin/products/shades', need: 'manage_products' },
  { prefix: '/admin/products', need: MEDIA_ACCESS },
  { prefix: '/admin/qr-studio', need: MEDIA_ACCESS },
  { prefix: '/admin/staff-media', need: 'staff-photos' },
  { prefix: '/admin/scoreboard', need: 'owner' },
  { prefix: '/admin/dealers', need: 'dealers' },
  { prefix: '/admin', need: 'owner' },
  { prefix: '/team', need: 'team' },
  { prefix: '/pending', need: 'pending' },
  { prefix: '/ops', need: 'ops' },
  { prefix: '/pickup', need: 'pickup' },
  { prefix: '/account/ai-access', need: 'ai' },
];

/** Customer-facing and sales pages a Digital Marketing login never opens, whatever its flags (the pages refuse it too). */
const MARKETING_CLOSED = ['/orders', '/customers', '/complaints', '/demand', '/kiosk', '/catalogue/lookbook'];
/** The same for INDFURN Team. Orders, customers and complaints are already closed by its flags. */
const SHOWROOM_CLOSED = ['/kiosk', '/catalogue/lookbook'];

/** Whether this person would get the page rather than a "denied" redirect. Longest prefix wins; unlisted paths (/, /account) are open. */
export function canOpen(profile: NavProfile, href: string): boolean {
  const path = href.split(/[?#]/)[0];
  const closed = isDigitalMarketing(profile) ? MARKETING_CLOSED : isShowroomClosed(profile) ? SHOWROOM_CLOSED : [];
  if (closed.some((p) => path === p || path.startsWith(`${p}/`))) return false;
  const rule = ROUTE_PERMISSION.filter((r) => path === r.prefix || path.startsWith(`${r.prefix}/`)).sort((a, b) => b.prefix.length - a.prefix.length)[0];
  if (!rule) return true;
  if (rule.need === 'owner') return profile.role === 'super_admin';
  if (rule.need === 'team') return canManageTeam(profile);
  if (rule.need === 'staff-photos') return canManageStaffPhotos(profile);
  if (rule.need === 'pending') return pendingTabs(profile).length > 0;
  if (rule.need === 'dealers') return canApproveDealers(profile);
  if (rule.need === 'promotions-admin') return canManagePromotions(profile);
  if (rule.need === 'ops') return can(profile, 'ops');
  if (rule.need === 'pickup') return can(profile, 'pickup');
  if (rule.need === 'ai') return profile.role === 'super_admin' || canRequestAiAccess(profile);
  return canAccess(profile, rule.need);
}
