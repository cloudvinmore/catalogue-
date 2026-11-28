export const INTERNAL_ROLES = ['super_admin', 'sales_staff', 'warehouse_staff'] as const;
export const DEALER_ROLES = ['dealer_owner', 'dealer_staff'] as const;
export type InternalRole = (typeof INTERNAL_ROLES)[number];
export type UserRole = InternalRole | (typeof DEALER_ROLES)[number];

export const BRANDS = ['WESTLA', 'WONDERWOOD', 'GENERAL'] as const;
export type Brand = (typeof BRANDS)[number];

export const BRAND_LABEL: Record<Brand, string> = {
  WESTLA: 'Westla',
  WONDERWOOD: 'Wonderwood',
  GENERAL: 'General',
};

export const ROLE_LABEL: Record<UserRole, string> = {
  super_admin: 'Admin',
  sales_staff: 'Sales',
  warehouse_staff: 'Warehouse',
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
}

export interface EmployeeRow extends SessionProfile {
  phone: string | null;
  organisation: string | null;
  doj: string | null;
  blood_group: string | null;
  emergency_phone: string | null;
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
}

/** Price-free shapes from products_public / product_variants_public. */
export type PublicProduct = Omit<ProductRow, 'dp_price' | 'mrp_price' | 'gst_rate'>;
export type PublicVariant = Omit<VariantRow, 'price_delta'>;
