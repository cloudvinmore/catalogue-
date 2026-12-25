import type { PublishStatus } from '@/lib/publish';
import type { PermissionSet } from '@/lib/auth/permissions';

/** Owner → Managers → feature-controlled staff. Order = the order roles are offered in pickers. */
export const INTERNAL_ROLES = ['super_admin', 'manager', 'sales_staff', 'marketing_staff', 'ops_staff'] as const;
/** Retired in Phase 1 (028): no sign-in and no rights. Kept so old records still read correctly. */
export const RETIRED_ROLES = ['warehouse_staff', 'production_staff', 'accounts_staff', 'security_staff'] as const;
export const DEALER_ROLES = ['dealer_owner', 'dealer_staff'] as const;
export type InternalRole = (typeof INTERNAL_ROLES)[number];
export type RetiredRole = (typeof RETIRED_ROLES)[number];
export type UserRole = InternalRole | RetiredRole | (typeof DEALER_ROLES)[number];

/** Stored brand values (Postgres enum). Never rename these; the names people read come from `formatBrandLabel` in catalogue-shared.ts. */
export const BRANDS = ['WESTLA', 'WONDERWOOD', 'GENERAL'] as const;
export type Brand = (typeof BRANDS)[number];

export const ROLE_LABEL: Record<UserRole, string> = {
  super_admin: 'Owner',
  manager: 'Manager',
  sales_staff: 'Sales',
  marketing_staff: 'Digital Marketing',
  ops_staff: 'Operations',
  warehouse_staff: 'Warehouse (retired)',
  accounts_staff: 'Accounts (retired)',
  production_staff: 'Production (retired)',
  security_staff: 'Security (retired)',
  dealer_owner: 'Dealer owner',
  dealer_staff: 'Dealer staff',
};

export interface SessionProfile {
  id: string;
  employee_code: string | null;
  full_name: string;
  designation: string | null;
  department: string | null;
  role: UserRole;
  /** Reporting line (Phase A): the manager or owner this person reports to. */
  manager_id: string | null;
  /** Effective feature flags: stored flags with every role/department ceiling applied (see src/lib/auth/permissions.ts). */
  permissions: PermissionSet;
  /** Signed in with a temporary password: nothing opens until they choose their own. */
  mustChangePassword: boolean;
  /** Short-lived signed link to their own portrait (staff-avatars), or null. */
  avatarUrl: string | null;
  /** A salesperson the owner's switch currently lets approve their own dealers (043). Unset for everyone else. */
  dealerSelfApproval?: boolean;
}

export interface EmployeeRow extends Omit<SessionProfile, 'permissions' | 'manager_id' | 'mustChangePassword' | 'avatarUrl' | 'dealerSelfApproval'> {
  /** Reporting line: the manager (or owner) this person reports to. */
  manager_id: string | null;
  /** Stored flags (the effective set comes from effectivePermissions(role, department, permissions)). */
  permissions: Record<string, unknown>;
  phone: string | null;
  organisation: string | null;
  doj: string | null;
  blood_group: string | null;
  emergency_phone: string | null;
  /** Public ID card (014): the link token, the portrait's path in staff-avatars, and the phone opt-in. */
  id_card_token: string;
  avatar_path: string | null;
  show_phone_on_card: boolean;
  show_emergency_on_card: boolean;
  /** Signed by the page for display; never stored. */
  avatarUrl?: string | null;
  is_active: boolean;
  approval_status: 'APPROVED' | 'PENDING' | 'REJECTED';
  created_at: string;
}

/** Product as stored (contains prices — only for super_admin / sales_staff code paths). */
export interface ProductRow {
  id: string;
  sku_code: string;
  name: string;
  brand: Brand;
  sub_brand: string | null;
  categories: string[];
  description: string | null;
  specs: Record<string, string>;
  manufacturer_info: string | null;
  dp_price: string;
  mrp_price: string;
  gst_rate: string;
  pieces_per_set: number;
  tags: string[];
  is_active: boolean;
  /** 018: only PUBLISHED products reach the catalogue. */
  publish_status: PublishStatus;
  submitted_by: string | null;
  review_note: string | null;
  /** 068: dedicated Promotions / clearance catalogue pool flag (preserves underlying brand). */
  is_promo?: boolean;
  /** 068: distinguishes physical display floor pieces vs. warehouse clearance stock. */
  promo_display_floor?: boolean;
  created_at: string;
  updated_at: string;
}

export interface VariantRow {
  id: string;
  product_id: string;
  variant_sku: string;
  color_name: string;
  color_hex: string | null;
  price_delta: string;
  images: string[];
  is_hero: boolean;
  is_active: boolean;
  /** 068: live promo stock count (used ONLY when parent product has is_promo = true). */
  promo_stock?: number | null;
}

/** Price-free shapes from products_public / product_variants_public. */
export type PublicProduct = Omit<ProductRow, 'dp_price' | 'mrp_price' | 'gst_rate'>;
export type PublicVariant = Omit<VariantRow, 'price_delta'>;
