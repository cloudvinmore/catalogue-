// Shared (client + server) permission model for the Owner → Managers → feature-controlled staff hierarchy.
// The database is the real gate: app.effective_permissions / app.has_permission / app.guard_profile_write in
// supabase/migrations/008_manager_hierarchy_permissions.sql. This file mirrors those rules for routing and UI, and
// `npm run local:smoke` checks that both give the same answer. Change them together.
import type { InternalRole, UserRole } from '@/lib/types';

export const PERMISSIONS = [
  'view_catalogue',
  'view_mrp',
  'view_dp',
  'manage_customers',
  'create_orders',
  'verify_stock',
  'log_claims',
  'manage_products',
  'manage_team',
  'manage_media',
  'verify_payments',
  'manage_despatch',
  'gate_security',
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export type PermissionSet = Record<Permission, boolean>;

/** Sentence-case labels and one-line notes for the /team and /admin/employees permission pickers. */
export const PERMISSION_LABEL: Record<Permission, { label: string; note: string }> = {
  view_catalogue: { label: 'Browse catalogue', note: 'Catalogue, brands and categories' },
  view_mrp: { label: 'See MRP', note: 'Retail prices on cards and product pages' },
  view_dp: { label: 'See dealer price', note: 'DP for B2B customers (needs MRP)' },
  manage_customers: { label: 'Customers and visits', note: 'Add customers, start visits, GST check' },
  create_orders: { label: 'Create orders', note: 'Drafts, quotations, PIs and payments (needs MRP)' },
  verify_stock: { label: 'Verify stock', note: 'Confirm quantities before a PI is locked (needs MRP)' },
  log_claims: { label: 'Log claims', note: 'Damage, missing part or return' },
  manage_products: { label: 'Manage products', note: 'Products, prices, photos, QR stickers and Home banners (needs dealer price)' },
  manage_team: { label: 'Manage team', note: 'Managers only: add and edit their own staff' },
  manage_media: { label: 'Product images & banners', note: 'Product photos and details, Home banners and staff ID photos. Never prices' },
  verify_payments: { label: 'Verify payments', note: 'Confirm offline advances and unlock warehouse despatch (needs MRP)' },
  manage_despatch: { label: 'Despatch & gate pass', note: 'Price-free loading sheets and Gate Pass QRs for paid orders' },
  gate_security: { label: 'Security gate portal', note: 'Log incoming/outgoing vehicles with plate photos and confirm gate exits' },
};

/** Roles a manager may create and manage. Never super_admin, manager or dealer roles. */
export const TEAM_ROLES = ['sales_staff', 'warehouse_staff', 'accounts_staff', 'production_staff', 'marketing_staff'] as const satisfies readonly InternalRole[];
export type TeamRole = (typeof TEAM_ROLES)[number];

/**
 * Roles Graphics may send for approval (SQL: submit_staff_request, 024). Security is not a team role: managers cannot create or
 * manage it, it belongs to no manager's team, and only the owner approves such a request.
 */
export const REQUEST_ROLES = [...TEAM_ROLES, 'security_staff'] as const satisfies readonly InternalRole[];
export type RequestRole = (typeof REQUEST_ROLES)[number];

/** The department a gate account sits in. The owner's forms set it together with the Security role. */
export const SECURITY_DEPARTMENT = 'Security';

/** The role most likely being added, from the department it joins. */
export function suggestedRole(department: string | null | undefined): TeamRole {
  const d = (department ?? '').toLowerCase();
  if (d.includes('warehouse')) return 'warehouse_staff';
  if (d.includes('production')) return 'production_staff';
  if (d.includes('account')) return 'accounts_staff';
  return 'sales_staff';
}

export function isTeamRole(role: string | null | undefined): role is TeamRole {
  return (TEAM_ROLES as readonly string[]).includes(role ?? '');
}

const INTERNAL: readonly string[] = ['super_admin', 'manager', 'sales_staff', 'warehouse_staff', 'accounts_staff', 'production_staff', 'marketing_staff', 'security_staff'];

const ROLE_DEFAULTS: Record<InternalRole, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  manager: ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'verify_stock', 'log_claims', 'manage_team'],
  sales_staff: ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'verify_stock', 'log_claims'],
  accounts_staff: ['view_catalogue', 'view_mrp', 'view_dp', 'create_orders', 'verify_stock', 'verify_payments'],
  warehouse_staff: ['view_catalogue', 'log_claims', 'manage_despatch'],
  production_staff: ['view_catalogue', 'log_claims'],
  marketing_staff: ['view_catalogue', 'manage_media'],
  security_staff: ['gate_security'],
};

const PRICE_BLOCKED_DEPARTMENT = /(warehouse|production)/i;

function fromList(list: readonly Permission[]): PermissionSet {
  return Object.fromEntries(PERMISSIONS.map((k) => [k, list.includes(k)])) as PermissionSet;
}

export const NO_PERMISSIONS: PermissionSet = fromList([]);

/** Flags a role starts with (SQL: app.default_permissions). */
export function defaultPermissions(role: UserRole | string | null | undefined): PermissionSet {
  return fromList(ROLE_DEFAULTS[role as InternalRole] ?? []);
}

/** Warehouse / production roles and anyone in a Warehouse or Production department: no prices, customers or orders (SQL: app.is_price_blocked). */
export function isPriceBlocked(role: UserRole | string | null | undefined, department: string | null | undefined): boolean {
  if (role === 'warehouse_staff' || role === 'production_staff' || role === 'security_staff') return true;
  return role !== 'super_admin' && PRICE_BLOCKED_DEPARTMENT.test(department ?? '');
}

/**
 * Applies every ceiling to stored flags (SQL: app.effective_permissions). Fails closed: anything that is not literally
 * `true` is false, unknown keys are ignored, a non-internal role gets nothing, the owner gets everything.
 */
export function effectivePermissions(role: UserRole | string | null | undefined, department: string | null | undefined, stored: unknown): PermissionSet {
  if (role === 'super_admin') return defaultPermissions('super_admin');
  if (!INTERNAL.includes(role ?? '')) return { ...NO_PERMISSIONS };
  const f = (stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) as Record<string, unknown>;
  const on = (k: Permission) => f[k] === true;
  if (role === 'security_staff') {
    return { ...NO_PERMISSIONS, gate_security: on('gate_security') };
  }
  const blocked = isPriceBlocked(role, department);
  // Digital Marketing: never any price, customers, orders or product pricing; claims only if switched on.
  const mkt = role === 'marketing_staff';
  const mrp = on('view_mrp') && !blocked && !mkt;
  const dp = on('view_dp') && mrp;
  return {
    view_catalogue: on('view_catalogue'),
    view_mrp: mrp,
    view_dp: dp,
    manage_customers: on('manage_customers') && !blocked && !mkt,
    create_orders: on('create_orders') && mrp && !mkt,
    verify_stock: on('verify_stock') && mrp && !mkt,
    log_claims: on('log_claims'),
    manage_products: on('manage_products') && dp,
    manage_team: on('manage_team') && role === 'manager',
    manage_media: on('manage_media') && on('view_catalogue') && !blocked,
    verify_payments: on('verify_payments') && mrp,
    manage_despatch: on('manage_despatch') && !mkt,
    gate_security: on('gate_security') && !mkt,
  };
}

type WithPermissions = { role: UserRole; permissions: PermissionSet } | null | undefined;

/** One flag, or any of several. UI and routing hint only: RLS and the SQL guards are the real gate. */
export function canAccess(profile: { permissions: PermissionSet } | null | undefined, permission: Permission | readonly Permission[]): boolean {
  if (!profile) return false;
  const list = typeof permission === 'string' ? [permission] : permission;
  return list.some((p) => profile.permissions[p] === true);
}

/** A manager may add Digital Marketing staff from the Sales & Marketing department, holding media rights (leave `holder` out for the owner). */
export function canAddMarketing(department: string | null | undefined, holder?: PermissionSet): boolean {
  return /(sales|marketing)/i.test(department ?? '') && (!holder || holder.manage_media || holder.manage_products);
}

/** `manage_products` includes media rights (SQL: app.can_manage_media). */
export const MEDIA_ACCESS = ['manage_products', 'manage_media'] as const satisfies readonly Permission[];

/** Can open order screens at all (create drafts, verify stock, or verify payments). */
export function canWorkOrders(profile: WithPermissions): boolean {
  return canAccess(profile, ['create_orders', 'verify_stock', 'verify_payments']);
}

/** May open /team: managers (with manage_team) and the owner. */
export function canManageTeam(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || (profile.role === 'manager' && profile.permissions.manage_team));
}

/**
 * Where a person lands after signing in (and the fallback when no `next` is given): Home for standard roles,
 * /gate directly for Security Staff. Home needs no flag, so a denied redirect can never loop.
 * A safe `next` (a scanned product QR, a deep link) still wins: callers pass this only as the fallback of `safeNextPath`.
 */
export function getHomeRouteForUser(profile: WithPermissions): string {
  if (!profile) return '/login';
  if (profile.role === 'security_staff') return '/gate';
  return '/';
}

/**
 * The page a role works from most (the Home denied note offers it as "Go to my start screen"). Every target is a page the person
 * can open; the last fallback is Home.
 */
export function getStartScreenForUser(profile: WithPermissions): string {
  if (!profile) return '/login';
  if (profile.role === 'super_admin') return '/admin/employees';
  if (profile.role === 'security_staff') return '/gate';
  if (canManageTeam(profile)) return '/team';
  const p = profile.permissions;
  if (p.view_catalogue && p.manage_customers) return '/catalogue'; // sales
  if (p.create_orders || p.verify_stock || p.verify_payments) return '/orders'; // accounts / orders desk
  if (p.manage_products || p.manage_media) return '/admin/products'; // catalogue editor or marketing (photos, banners)
  if (!p.view_catalogue) {
    if (p.manage_despatch) return '/despatch';
    if (p.gate_security) return '/gate';
    return '/'; // nothing to browse: the home page lists what this account can do
  }
  if (!p.view_mrp) return '/scan'; // warehouse, production: price-free scanning
  return '/catalogue';
}

/** The departments on the staff list (filter pills, department picker). Free text is still allowed in the database. */
export const DEPARTMENTS = ['Sales & Marketing', 'Warehouse & Logistics', 'Production', 'Accounts & Admin', SECURITY_DEPARTMENT] as const;

/** Case-insensitive department match for filter pills. */
export function sameDepartment(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

/** Shown once above the switches (not on every row) when a department or role ceiling removes the price, customer and order features. */
export const PRICE_BLOCK_REASON = 'Warehouse and production never see prices, customers or orders';

const MARKETING_BLOCKED: readonly Permission[] = ['view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'verify_stock', 'manage_products', 'verify_payments', 'manage_despatch', 'gate_security'];
const MARKETING_BLOCK_REASON = 'Not available to Digital Marketing';
/** Shown once above the switches of a Security account, where every other switch is locked off. */
export const SECURITY_ONLY_NOTE = 'Security accounts have access to the Gate Portal only.';

export type PermissionState = { checked: boolean; disabled: boolean; reason?: string };

/**
 * What a permission switch should look like for one person: the EFFECTIVE value, and whether it can be flipped.
 * `holder` is the flags of the person making the change (a manager); leave it out for the owner. Mirrors the SQL ceilings
 * and app.guard_profile_write: nobody can switch on a flag a ceiling forbids, and a manager cannot switch on a flag they lack
 * (switching one OFF is always allowed). The database re-checks all of it, this only keeps the UI honest.
 */
export function permissionStates(
  role: UserRole | string,
  department: string | null | undefined,
  stored: unknown,
  holder?: PermissionSet,
): Record<Permission, PermissionState> {
  const eff = effectivePermissions(role, department, stored);
  const blocked = isPriceBlocked(role, department);
  const out = {} as Record<Permission, PermissionState>;
  for (const key of PERMISSIONS) {
    let reason: string | undefined;
    if (role === 'security_staff' && key !== 'gate_security') reason = SECURITY_ONLY_NOTE;
    else if (blocked && PRICE_DEPENDENT.includes(key)) reason = PRICE_BLOCK_REASON;
    else if (role === 'marketing_staff' && MARKETING_BLOCKED.includes(key)) reason = MARKETING_BLOCK_REASON;
    else if ((key === 'view_dp' || key === 'create_orders' || key === 'verify_stock' || key === 'verify_payments') && !eff.view_mrp) reason = 'Switch on "See MRP" first';
    else if (key === 'manage_products' && !eff.view_dp) reason = 'Switch on "See dealer price" first';
    else if (key === 'manage_team' && role !== 'manager') reason = 'Only managers can manage a team';
    else if (key === 'manage_media' && !eff.view_catalogue) reason = 'Switch on "Browse catalogue" first';
    else if (holder && !holder[key] && !(key === 'manage_media' && holder.manage_products)) reason = 'You do not have this yourself';
    // The gate portal is all a Security account has, so it is not switched off here (block the account instead).
    if (role === 'security_staff' && key === 'gate_security') out[key] = { checked: eff[key], disabled: eff[key], reason: eff[key] ? 'Always on for Security accounts' : undefined };
    // Manage products includes media rights, so the switch reads as on and cannot be turned off on its own.
    else if (key === 'manage_media' && eff.manage_products) out[key] = { checked: true, disabled: true, reason: 'Included with "Manage products"' };
    else out[key] = { checked: eff[key], disabled: !!reason && !eff[key], reason };
  }
  return out;
}

const PRICE_DEPENDENT: readonly Permission[] = ['view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'verify_stock', 'verify_payments', 'manage_products', 'manage_media'];

/** Flags after flipping one switch, with every ceiling applied (turning MRP off also turns off dealer price, orders, ...). */
export function togglePermission(
  role: UserRole | string,
  department: string | null | undefined,
  stored: unknown,
  key: Permission,
  value: boolean,
): PermissionSet {
  const current = effectivePermissions(role, department, stored);
  return effectivePermissions(role, department, { ...current, [key]: value });
}

/**
 * Graphics / Digital Marketing (SQL: app.is_graphics): media rights without product pricing, never the owner or a manager.
 * They upload staff ID photos and product photos, and no screen of theirs for that work carries a price.
 */
export function isGraphics(profile: WithPermissions): boolean {
  return !!profile && profile.role !== 'super_admin' && profile.role !== 'manager' && profile.permissions.manage_media && !profile.permissions.manage_products;
}

/**
 * May see who is waiting for an ID photo, add it and open the studio (SQL: app.can_work_staff_photos): the owner, or anyone
 * with media rights, whether or not they also edit prices. Managers without media rights only upload for their own team (022).
 */
export function canManageStaffPhotos(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || canAccess(profile, MEDIA_ACCESS));
}

/** May send a new person to a manager for approval (SQL: submit_staff_request): Graphics and the owner. */
export function canSubmitStaffRequests(profile: WithPermissions): boolean {
  return profile?.role === 'super_admin' || isGraphics(profile);
}

/**
 * May approve or reject a discount (SQL: app.can_review_discounts): the owner, or a manager who sees MRP and creates
 * orders. Never warehouse, production, Graphics, Security or sales staff. The database also limits a manager to their
 * own team and the manager limit.
 */
export function canReviewDiscounts(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || (profile.role === 'manager' && profile.permissions.view_mrp && profile.permissions.create_orders));
}

/**
 * May send "Ask Warehouse" stock pings (SQL: app.can_request_stock_check): the owner, or anyone who creates orders or handles
 * customers. Warehouse, production, Graphics and Security can hold neither flag.
 */
export function canRequestStockCheck(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || canAccess(profile, ['create_orders', 'manage_customers']));
}

/** May answer stock pings and see all of them (SQL: app.can_answer_stock_checks): the owner, despatch holders and warehouse staff. */
export function canAnswerStockChecks(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || profile.role === 'warehouse_staff' || canAccess(profile, 'manage_despatch'));
}

export const PENDING_TABS = ['discounts', 'photos', 'pricing', 'staff-photo', 'staff-verify', 'waiting', 'mine'] as const;
export type PendingTab = (typeof PENDING_TABS)[number];

/**
 * The /pending lists this person sees. Empty = no Pending page.
 * `discounts`: whoever can review one (money, so nobody price-blocked). `photos` and `staff-photo`: the owner and everyone with media rights, any role. `waiting`: the owner, and managers without
 * media rights, so what they sent for photos stays in sight. `mine`: what Graphics sent for review.
 */
export function pendingTabs(profile: WithPermissions): PendingTab[] {
  if (!profile) return [];
  const media = canManageStaffPhotos(profile); // media rights and the owner
  return PENDING_TABS.filter((tab) => {
    if (tab === 'discounts') return canReviewDiscounts(profile);
    if (tab === 'photos' || tab === 'staff-photo') return media;
    if (tab === 'pricing') return profile.permissions.manage_products;
    if (tab === 'staff-verify') return canManageTeam(profile);
    if (tab === 'waiting') return profile.role === 'super_admin' || (!media && (canManageTeam(profile) || (profile.role === 'manager' && profile.permissions.manage_products)));
    return canSubmitStaffRequests(profile);
  });
}
