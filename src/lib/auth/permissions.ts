// Shared (client + server) permission model for the Owner → Managers → feature-controlled staff hierarchy.
// The database is the real gate: app.effective_permissions / app.has_permission / app.guard_profile_write in
// supabase/migrations/008_manager_hierarchy_permissions.sql, with the current keys and ceilings in 045_ops_role_and_duties.sql. This file mirrors those rules for routing and UI, and
// `npm run local:smoke` checks that both give the same answer. Change them together.
import { DEALER_ROLES, INTERNAL_ROLES, RETIRED_ROLES, type InternalRole, type UserRole } from '@/lib/types';
import { safeNextPath } from '@/lib/utils';

/** The INDFURN Team duties (045): flags only an `ops_staff` account (and the owner) ever holds. No duty at all = a driver. */
export const OPS_DUTIES = ['ops_dispatch', 'ops_receiving', 'ops_warehouse', 'ops_service', 'ops_accounts'] as const;
export type OpsDuty = (typeof OPS_DUTIES)[number];

export function isOpsDuty(key: string): key is OpsDuty {
  return (OPS_DUTIES as readonly string[]).includes(key);
}

export const PERMISSIONS = [
  'view_catalogue',
  'view_mrp',
  'view_dp',
  'manage_customers',
  'create_orders',
  'manage_products',
  'manage_team',
  'manage_media',
  ...OPS_DUTIES,
] as const;
export type Permission = (typeof PERMISSIONS)[number];
export type PermissionSet = Record<Permission, boolean>;

/** Sentence-case labels and one-line notes for the /team and /admin/employees permission pickers. */
export const PERMISSION_LABEL: Record<Permission, { label: string; note: string }> = {
  view_catalogue: { label: 'Browse catalogue', note: 'Catalogue, brands and categories' },
  view_mrp: { label: 'View MRP', note: 'Retail prices on cards and product pages' },
  view_dp: { label: 'View dealer price', note: 'DP for B2B customers (needs MRP)' },
  manage_customers: { label: 'Customers', note: 'Add and attend customers, GST check' },
  create_orders: { label: 'Create quotations', note: 'Drafts and quotations (needs MRP)' },
  manage_products: { label: 'Manage products', note: 'Products, prices, photos, QR stickers and Home banners (needs dealer price)' },
  manage_team: { label: 'Manage team', note: 'Managers only: add and edit their own staff' },
  manage_media: { label: 'Product images & banners', note: 'Product photos and details, Home banners and staff ID photos. Never prices' },
  ops_dispatch: { label: 'Dispatch', note: 'Assigns drivers and vehicles, prints handover vouchers' },
  ops_receiving: { label: 'Receiving', note: 'Receives returns and recommends one of the four outcomes: stock, repair to stock, repair to promo or scrap' },
  ops_warehouse: { label: 'Warehouse manager', note: 'Confirms what happens to a return, and is alerted when one is overdue (24 hours unless changed)' },
  ops_service: { label: 'Service', note: 'Owns Repair & Service, Technical Guidance and spare part identification' },
  ops_accounts: { label: 'Accounts', note: 'Records the credit note reference and closes return tickets. Never amounts' },
};

/** Roles a manager may create and manage. Never super_admin, manager or dealer roles. */
export const TEAM_ROLES = ['sales_staff', 'marketing_staff'] as const satisfies readonly InternalRole[];
export type TeamRole = (typeof TEAM_ROLES)[number];

/** Roles Graphics may send for approval (SQL: submit_staff_request, 028). */
export const REQUEST_ROLES = TEAM_ROLES;
export type RequestRole = TeamRole;

/** The role a new hire starts as in the add forms. */
export const DEFAULT_TEAM_ROLE: TeamRole = 'sales_staff';

export function isTeamRole(role: string | null | undefined): role is TeamRole {
  return (TEAM_ROLES as readonly string[]).includes(role ?? '');
}

const ROLE_DEFAULTS: Record<InternalRole, readonly Permission[]> = {
  super_admin: PERMISSIONS,
  manager: ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_team'],
  sales_staff: ['view_catalogue', 'view_mrp', 'view_dp', 'manage_customers', 'create_orders'],
  marketing_staff: ['view_catalogue', 'manage_media'],
  ops_staff: ['view_catalogue'],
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

/** INDFURN Team, retired roles and anyone in a Warehouse or Production department: no prices, customers or orders (SQL: app.is_price_blocked). */
export function isPriceBlocked(role: UserRole | string | null | undefined, department: string | null | undefined): boolean {
  if (role === 'ops_staff') return true;
  if ((RETIRED_ROLES as readonly string[]).includes(role ?? '')) return true;
  return role !== 'super_admin' && PRICE_BLOCKED_DEPARTMENT.test(department ?? '');
}

/**
 * Applies every ceiling to stored flags (SQL: app.effective_permissions). Fails closed: anything that is not literally
 * `true` is false, unknown keys are ignored, a non-internal role gets nothing, the owner gets everything.
 */
export function effectivePermissions(role: UserRole | string | null | undefined, department: string | null | undefined, stored: unknown): PermissionSet {
  if (role === 'super_admin') return defaultPermissions('super_admin');
  if (!(INTERNAL_ROLES as readonly string[]).includes(role ?? '')) return { ...NO_PERMISSIONS };
  const f = (stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {}) as Record<string, unknown>;
  const on = (k: Permission) => f[k] === true;
  // INDFURN Team: built up from all-false. No other stored flag is even read for this role.
  if (role === 'ops_staff') return { ...NO_PERMISSIONS, view_catalogue: on('view_catalogue'), ...Object.fromEntries(OPS_DUTIES.map((k) => [k, on(k)])) };
  const blocked = isPriceBlocked(role, department);
  // Digital Marketing: MRP only when the owner switches "Show MRP" on; never dealer price, customers, orders or product pricing.
  const mkt = role === 'marketing_staff';
  const mrp = on('view_mrp') && !blocked;
  const dp = on('view_dp') && mrp && !mkt;
  return {
    ...NO_PERMISSIONS, // every ops_* duty stays false outside the Team role
    view_catalogue: on('view_catalogue'),
    view_mrp: mrp,
    view_dp: dp,
    manage_customers: on('manage_customers') && !blocked && !mkt,
    create_orders: on('create_orders') && mrp && !mkt,
    manage_products: on('manage_products') && dp,
    manage_team: on('manage_team') && role === 'manager',
    manage_media: on('manage_media') && on('view_catalogue') && !blocked,
  };
}

type WithPermissions = { role: UserRole; permissions: PermissionSet; dealerSelfApproval?: boolean } | null | undefined;

/** Routing also reads the department: it is what tells a driver from a Production or Support login. */
type Routed = { role: UserRole; department: string | null; permissions: PermissionSet } | null | undefined;

/** One flag, or any of several. UI and routing hint only: RLS and the SQL guards are the real gate. */
/**
 * Whose orders and customers this person sees (048). The owner and managers see everyone's (null); anyone else only their
 * own, and this is the id to scope by. Mirrors SQL `app.sees_all_sales_data()`: RLS is the gate, server reads repeat it.
 */
export function ownSalesScope(profile: { id: string; role: string } | null | undefined): string | null {
  if (!profile || profile.role === 'super_admin' || profile.role === 'manager') return null;
  return profile.id;
}

export function canAccess(profile: { permissions: PermissionSet } | null | undefined, permission: Permission | readonly Permission[]): boolean {
  if (!profile) return false;
  const list = typeof permission === 'string' ? [permission] : permission;
  return list.some((p) => profile.permissions[p] === true);
}

/** The emergency release of a visit someone left open (SQL: public.close_customer_visit): the owner, or a manager who runs a team. */
export function canReleaseVisit(profile: { role: string; permissions: PermissionSet }): boolean {
  return profile.role === 'super_admin' || (profile.role === 'manager' && profile.permissions.manage_team && profile.permissions.manage_customers);
}

/** A manager may add Digital Marketing staff from the Sales & Marketing department, holding media rights (leave `holder` out for the owner). */
export function canAddMarketing(department: string | null | undefined, holder?: PermissionSet): boolean {
  return /(sales|marketing)/i.test(department ?? '') && (!holder || holder.manage_media || holder.manage_products);
}

/** `manage_products` includes media rights (SQL: app.can_manage_media). */
export const MEDIA_ACCESS = ['manage_products', 'manage_media'] as const satisfies readonly Permission[];

/** Can open order screens at all. */
export function canWorkOrders(profile: WithPermissions): boolean {
  return canAccess(profile, 'create_orders');
}

/** /admin/dealers: the owner, and managers who handle customers (SQL: app.can_approve_dealers). */
export function canApproveDealers(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || (profile.role === 'manager' && profile.permissions.manage_customers));
}

/** /admin/promotions and all promo stock mutations: Owner or a Manager with manage_products ONLY (SQL: app.can_manage_promotions). */
export function canManagePromotions(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || (profile.role === 'manager' && profile.permissions.manage_products));
}

/**
 * May download a ticket's handover voucher: dispatch, service and complaint approvers (047). The database checks again in
 * get_complaint_voucher_data, which also wants a dispatch or service task on that ticket.
 */
export function canPrintVoucher(profile: WithPermissions): boolean {
  return !!profile && (profile.permissions.ops_dispatch || profile.permissions.ops_service || canApproveDealers(profile));
}

/**
 * May invite a B2B customer to the dealer portal: the owner, managers and sales staff who handle customers. Never
 * Digital Marketing, a retired role or a dealer. The database re-checks `manage_customers` (create_dealer_invite, 030).
 */
export function canInviteDealers(profile: WithPermissions): boolean {
  return !!profile && ['super_admin', 'manager', 'sales_staff'].includes(profile.role) && profile.permissions.manage_customers;
}

/**
 * A dealer's salesperson is always a Sales Staff member (049), so the owner and managers name one when they invite. A
 * salesperson's own invite is theirs.
 */
export function mustPickDealerSalesperson(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || profile.role === 'manager');
}

/**
 * A salesperson approving the dealers they invited, with MRP only, while the owner's switch is on (043, SQL:
 * app.salesperson_can_approve_dealers). Not an approver: /admin/dealers and every other dealer control stay closed.
 */
export function canSelfApproveDealers(profile: WithPermissions): boolean {
  return !!profile && profile.role === 'sales_staff' && profile.permissions.manage_customers && profile.dealerSelfApproval === true;
}

/** That salesperson has no other Pending list: their dock stays as it is and the top bar shows Pending only when one waits. */
export function ownDealersOnly(profile: WithPermissions): boolean {
  return canSelfApproveDealers(profile) && pendingTabs(profile).length === 1;
}

/** May open /team: managers (with manage_team) and the owner. */
export function canManageTeam(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'super_admin' || (profile.role === 'manager' && profile.permissions.manage_team));
}

/**
 * The pre-045 driver form: a sales or marketing account whose every switch is off. It has no catalogue, price, customer or
 * order, and no longer return pickup either (`canHandleReturnPickup`): a driver is an INDFURN Team login.
 */
export function isPickupOnly(profile: WithPermissions): boolean {
  return !!profile && (profile.role === 'marketing_staff' || profile.role === 'sales_staff') && PERMISSIONS.every((p) => !profile.permissions[p]);
}

/**
 * A Digital Marketing login (SQL: app.is_digital_marketing): the catalogue and media workspace only. No orders, customers,
 * complaints, return pickup, shortlist, lookbook, kiosk or Present mode, and never GST rate or dealer price. The driver
 * account (marketing_staff with every switch off) is not one.
 */
export function isDigitalMarketing(profile: WithPermissions): boolean {
  return !!profile && profile.role === 'marketing_staff' && !isPickupOnly(profile);
}

/** An INDFURN Team login (045): the /ops app and the price-free catalogue. Never customers, orders or prices. */
export function isOpsStaff(profile: { role: string } | null | undefined): boolean {
  return profile?.role === 'ops_staff';
}

/** An INDFURN Team login with no desk duty. One in Warehouse & Logistics is a driver; elsewhere it is Production or Support. */
export function isOpsDriver(profile: WithPermissions): boolean {
  return isOpsStaff(profile) && OPS_DUTIES.every((k) => !profile!.permissions[k]);
}

/** A Warehouse & Logistics department, as the pickup rule reads it (SQL: app.handles_return_pickup). */
export const LOGISTICS_DEPARTMENT = /(warehouse|logistic|despatch|dispatch)/i;

/**
 * Who scans and confirms a dealer's return-pickup QR: the owner, Team people with Dispatch, Receiving or Warehouse manager, and
 * the drivers (Team, no desk duty, a Warehouse & Logistics department). Nobody else: not managers, sales or Digital Marketing,
 * not Accounts or Service alone, not Production or Support. Takes EFFECTIVE permissions.
 */
export function canHandleReturnPickup(profile: { role: UserRole | string; department: string | null; permissions: PermissionSet } | null | undefined): boolean {
  if (!profile) return false;
  if (profile.role === 'super_admin') return true;
  if (profile.role !== 'ops_staff') return false;
  const p = profile.permissions;
  if (p.ops_dispatch || p.ops_warehouse || p.ops_receiving) return true;
  return OPS_DUTIES.every((k) => !p[k]) && LOGISTICS_DEPARTMENT.test(profile.department ?? '');
}

/** What an INDFURN Team person does, as shown and filtered on /admin/employees. */
export type OpsFunction = 'Dispatch' | 'Receiving' | 'Warehouse Manager' | 'Service' | 'Accounts' | 'Driver' | 'Production' | 'Support';

const DUTY_FUNCTION: Record<OpsDuty, OpsFunction> = {
  ops_dispatch: 'Dispatch',
  ops_receiving: 'Receiving',
  ops_warehouse: 'Warehouse Manager',
  ops_service: 'Service',
  ops_accounts: 'Accounts',
};

/** One entry per desk duty held; with none, the department says which of Driver, Production or Support. Empty outside the Team role. */
export function opsFunctions(role: UserRole | string, department: string | null | undefined, permissions: unknown): OpsFunction[] {
  if (role !== 'ops_staff') return [];
  const p = effectivePermissions(role, department, permissions);
  const duties = OPS_DUTIES.filter((k) => p[k]);
  if (duties.length) return duties.map((k) => DUTY_FUNCTION[k]);
  if (LOGISTICS_DEPARTMENT.test(department ?? '')) return ['Driver'];
  return [/production/i.test(department ?? '') ? 'Production' : 'Support'];
}

/**
 * Logins that never open the customer-facing tools, whatever their flags: kiosk, shortlist, compare, lookbook and Present
 * mode. Digital Marketing and INDFURN Team.
 */
export function isShowroomClosed(profile: WithPermissions): boolean {
  return isDigitalMarketing(profile) || isOpsStaff(profile);
}

/**
 * Who hands their own public ID card (`/id/<token>`) to a customer: the "Show my card" QR, the close-session card link and the
 * contact QR in the staff lookbook. Never the owner (no public card), Digital Marketing (no customer work, 036), INDFURN Team or a driver.
 */
export function sharesOwnCard(profile: WithPermissions): boolean {
  return (
    !!profile &&
    profile.role !== 'super_admin' &&
    (INTERNAL_ROLES as readonly string[]).includes(profile.role) &&
    !isShowroomClosed(profile) &&
    !isPickupOnly(profile)
  );
}

/**
 * The person's own Home: `/` (which needs no flag, so a denied redirect can never loop), `/pickup` for a Team driver (no duty,
 * Warehouse & Logistics), `/ops` for the rest of INDFURN Team, `/dealer` for dealers.
 */
export function getHomeRouteForUser(profile: Routed): string {
  if (!profile) return '/login';
  if (isOpsDriver(profile) && canHandleReturnPickup(profile)) return '/pickup';
  if (isOpsStaff(profile)) return '/ops';
  // Dealers have their own app: sending them to '/' would bounce between the internal layout and /login.
  return (DEALER_ROLES as readonly string[]).includes(profile.role) ? '/dealer' : '/';
}

/** Screens a person reaches from the dock or the menu: one path segment, any `/admin/<page>`, and the Team job board. */
const SECTION_SCREEN = /^\/([^/]*)$|^\/admin\/[^/]+\/?$|^\/ops\/jobs\/?$/;

/**
 * Where a sign-in ends up (password, passkey, and a signed-in person opening a sign-in door): their Home. `next` wins only when
 * it names one particular thing (a scanned `/p/<SKU>`, a product, an order, a form left open by the idle lock). A section
 * screen such as `/catalogue`, `/team` or `/admin/employees` is only where the last session happened to be, so it opens Home.
 */
export function getPostSignInRoute(profile: Routed, next: unknown): string {
  const home = getHomeRouteForUser(profile);
  const target = safeNextPath(next, home);
  return SECTION_SCREEN.test(new URL(target, 'http://localhost').pathname) ? home : target;
}

/**
 * The page a role works from most (the Home denied note offers it as "Go to my start screen"). Every target is a page the person
 * can open; the last fallback is Home.
 */
export function getStartScreenForUser(profile: WithPermissions): string {
  if (!profile) return '/login';
  if (profile.role === 'super_admin') return '/admin/employees';
  if (isOpsStaff(profile)) return '/ops';
  if (canManageTeam(profile)) return '/team';
  const p = profile.permissions;
  if (p.view_catalogue && p.manage_customers) return '/catalogue'; // sales
  if (p.create_orders) return '/orders';
  if (p.manage_products || p.manage_media) return '/admin/products'; // catalogue editor or marketing (photos, banners)
  if (!p.view_catalogue) return '/'; // nothing to browse: the home page lists what this account can do
  if (!p.view_mrp) return '/scan'; // price-free scanning
  return '/catalogue';
}

/** The departments on the staff list (filter pills, department picker). Free text is still allowed in the database. */
export const DEPARTMENTS = ['Sales & Marketing', 'Warehouse & Logistics', 'Accounts & Admin', 'Production', 'Management'] as const;

/** Case-insensitive department match for filter pills. */
export function sameDepartment(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

/** Shown once above the switches (not on every row) when a department or role ceiling removes the price, customer and order features. */
export const PRICE_BLOCK_REASON = 'This role or department never sees prices, customers or quotations';

const MARKETING_BLOCKED: readonly Permission[] = ['view_dp', 'manage_customers', 'create_orders', 'manage_products'];
const OWNER_ONLY_REASON = 'Only the owner can switch this on or off';
/** The `view_mrp` switch reads differently on a Digital Marketing account, where only the owner may flip it (SQL: guard_profile_write). */
export const MARKETING_MRP_LABEL = { label: 'Show MRP', note: 'MRP in the catalogue, view only. Never dealer price, GST, quotations or customers' };
const MARKETING_BLOCK_REASON = 'Not available to Digital Marketing';
const OPS_BLOCK_REASON = 'Not available to Operations';
const DUTY_BLOCK_REASON = 'Only for the Team role';
export const CATALOGUE_REASON = 'Always on for staff';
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
    if (role === 'ops_staff' && key !== 'view_catalogue' && !isOpsDuty(key)) reason = OPS_BLOCK_REASON;
    else if (role !== 'ops_staff' && role !== 'super_admin' && isOpsDuty(key)) reason = DUTY_BLOCK_REASON;
    else if (blocked && PRICE_DEPENDENT.includes(key)) reason = PRICE_BLOCK_REASON;
    else if (role === 'marketing_staff' && MARKETING_BLOCKED.includes(key)) reason = MARKETING_BLOCK_REASON;
    else if ((key === 'view_dp' || key === 'create_orders') && !eff.view_mrp) reason = 'Switch on "View MRP" first';
    else if (key === 'manage_products' && !eff.view_dp) reason = 'Switch on "View dealer price" first';
    else if (key === 'manage_team' && role !== 'manager') reason = 'Only managers can manage a team';
    else if (key === 'manage_media' && !eff.view_catalogue) reason = 'Switch on "Browse catalogue" first';
    else if (holder && !holder[key] && !(key === 'manage_media' && holder.manage_products)) reason = 'Not included in your own permissions';
    // Every internal login browses the catalogue, so the switch cannot be turned off. One that is somehow off can still be turned on.
    if (key === 'view_catalogue' && eff.view_catalogue) out[key] = { checked: true, disabled: true, reason: CATALOGUE_REASON };
    // Manage products includes media rights, so the switch reads as on and cannot be turned off on its own.
    else if (key === 'manage_media' && eff.manage_products) out[key] = { checked: true, disabled: true, reason: 'Included with "Manage products"' };
    // "Show MRP" on Digital Marketing: locked for a manager both ways, on and off.
    else if (key === 'view_mrp' && role === 'marketing_staff' && holder && !blocked) out[key] = { checked: eff[key], disabled: true, reason: OWNER_ONLY_REASON };
    else out[key] = { checked: eff[key], disabled: !!reason && !eff[key], reason };
  }
  return out;
}

const PRICE_DEPENDENT: readonly Permission[] = ['view_mrp', 'view_dp', 'manage_customers', 'create_orders', 'manage_products', 'manage_media'];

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

export const PENDING_TABS = ['approvals', 'photos', 'pricing', 'staff-photo', 'staff-verify', 'details', 'waiting', 'mine', 'dealers', 'complaints'] as const;
export type PendingTab = (typeof PENDING_TABS)[number];

/**
 * The /pending lists this person sees. Empty = no Pending page.
 * `photos`, `staff-photo` and `details` (live products missing photos, MOQ, packing or availability): the owner and everyone
 * with media rights, any role. `waiting`: the owner, and managers without
 * media rights, so what they sent for photos stays in sight. `mine`: what Graphics and other media-only people sent for review.
 * `approvals` (039: submitted products and price / detail change requests): whoever publishes products (manage_products).
 * `dealers` (registrations and seat requests) and `complaints`: whoever approves dealers. A salesperson has `dealers`
 * alone, for their own registrations, while the owner's switch is on (043).
 */
export function pendingTabs(profile: WithPermissions): PendingTab[] {
  if (!profile) return [];
  const media = canManageStaffPhotos(profile); // media rights and the owner
  return PENDING_TABS.filter((tab) => {
    if (tab === 'photos' || tab === 'staff-photo' || tab === 'details') return media;
    if (tab === 'approvals' || tab === 'pricing') return profile.permissions.manage_products;
    if (tab === 'dealers') return canApproveDealers(profile) || canSelfApproveDealers(profile);
    if (tab === 'complaints') return canApproveDealers(profile);
    if (tab === 'staff-verify') return canManageTeam(profile);
    if (tab === 'waiting') return profile.role !== 'super_admin' && (!media && (canManageTeam(profile) || (profile.role === 'manager' && profile.permissions.manage_products)));
    // The owner approves: nothing of theirs waits for someone else.
    return profile.role !== 'super_admin' && (canSubmitStaffRequests(profile) || (media && !profile.permissions.manage_products));
  });
}
