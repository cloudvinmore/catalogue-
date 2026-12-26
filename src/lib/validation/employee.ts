import { z } from 'zod';
import { EMPLOYEE_CODE_RE } from '@/lib/auth/employee';
import { PERMISSIONS, REQUEST_ROLES, TEAM_ROLES, type Permission } from '@/lib/auth/permissions';
import { INTERNAL_ROLES } from '@/lib/types';

export const password = z
  .string()
  .min(8, 'At least 8 characters')
  .max(72, 'At most 72 characters')
  .regex(/[A-Za-z]/, 'Include a letter')
  .regex(/[0-9]/, 'Include a number');

/**
 * "799 414 6444", "799-414-6444", "(799) 414 6444", "+91 79941 46444", "07994146444" -> "7994146444".
 * Anything that still is not 10 digits is returned as-is so validation reports it.
 */
export function normalizePhone(raw: string): string {
  let v = raw.replace(/[\s\-().]/g, '');
  if (/^\+?91[0-9]{10}$/.test(v)) v = v.slice(-10);
  else if (/^0[0-9]{10}$/.test(v)) v = v.slice(1);
  return v;
}

/** "b+", "B +VE", "b positive", "ab-ve" -> "B+ve" / "AB-ve". Unrecognised text is returned unchanged. */
export function normalizeBloodGroup(raw: string): string {
  const v = raw.trim().toLowerCase().replace(/\s+/g, '');
  const m = /^(ab|a|b|o)(\+|-|positive|negative|pos|neg)(ve)?$/.exec(v);
  if (!m) return raw.trim();
  return `${m[1].toUpperCase()}${m[2].startsWith('+') || m[2].startsWith('pos') ? '+' : '-'}ve`;
}

export const BLOOD_GROUPS = ['A+ve', 'A-ve', 'B+ve', 'B-ve', 'AB+ve', 'AB-ve', 'O+ve', 'O-ve'] as const;

/** Optional 10-digit Indian mobile, tolerant of spaces, hyphens and +91. */
export const mobile = z
  .string()
  .default('')
  .transform((v) => normalizePhone(v.trim()))
  .pipe(z.string().regex(/^([6-9][0-9]{9})?$/, '10-digit mobile number'));

const isoDate = z
  .string()
  .trim()
  .default('')
  .refine((v) => v === '' || (/^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v))), 'Select a valid date');

const bloodGroup = z
  .string()
  .default('')
  .transform((v) => normalizeBloodGroup(v))
  .pipe(z.string().refine((v) => v === '' || (BLOOD_GROUPS as readonly string[]).includes(v), 'Choose a blood group'));

/** Optional staff ID card details (also printed in the card QR). */
export const cardFields = {
  organisation: z.string().trim().max(60).default('Indfurn'),
  doj: isoDate,
  blood_group: bloodGroup,
  emergency_phone: mobile,
};

export const ORGANISATIONS = ['Indfurn', 'Vinmore'] as const;

/**
 * Staff photos & IDs (016): the six columns media people may change. Strict, so a role or flag sent along is refused.
 * An unchanged older organisation is allowed through; update_staff_media_profile decides.
 */
export const staffMediaSchema = z.strictObject({
  id: z.string().uuid(),
  full_name: z.string().trim().min(2, 'Enter the full name').max(100),
  designation: z.string().trim().max(60),
  organisation: z.string().trim().max(60),
  phone: mobile,
  show_phone_on_card: z.boolean(),
  avatar_path: z.string().max(200).nullable(),
  /** The person saving was not shown the number: keep the stored one, whatever `phone` holds. */
  keep_phone: z.boolean().optional(),
});
export type StaffMediaInput = z.input<typeof staffMediaSchema>;

/** Feature flags sent from the console: known keys only, true/false only. Ceilings are applied by Postgres (and shown by permissionStates). */
export const permissionsSchema = z
  .object(Object.fromEntries(PERMISSIONS.map((k) => [k, z.boolean()])) as Record<Permission, z.ZodBoolean>)
  .partial()
  .strict()
  // Every internal login browses the catalogue: no save of the switches turns it off. Prices keep their own switches.
  .transform((flags) => ({ ...flags, view_catalogue: true }));

/** Reporting line: a profile id, or '' for nobody. The database checks that it is a manager or the owner. */
export const managerId = z.union([z.string().uuid(), z.literal('')]).default('');

export const employeeSchema = z.object({
  employee_code: z.string().trim().toUpperCase().regex(EMPLOYEE_CODE_RE, 'Like IN0000 or EMP-000 (letters, numbers, dash)'),
  full_name: z.string().trim().min(2, 'Enter the full name').max(100),
  phone: mobile,
  designation: z.string().trim().max(60).default(''),
  department: z.string().trim().max(60).default(''),
  ...cardFields,
  role: z.enum(INTERNAL_ROLES, { error: 'Choose a role' }),
  manager_id: managerId,
  password,
});
export type EmployeeInput = z.input<typeof employeeSchema>;

/** A manager adding to their own team: no manager role, department and reporting line are set by the server. */
export const teamMemberSchema = z.object({
  employee_code: employeeSchema.shape.employee_code,
  full_name: employeeSchema.shape.full_name,
  phone: mobile,
  designation: employeeSchema.shape.designation,
  ...cardFields,
  role: z.enum(TEAM_ROLES, { error: 'Choose a role' }),
  password,
});
export type TeamMemberInput = z.input<typeof teamMemberSchema>;

export const settingsSchema = z.object({
  company_profile: z.object({
    name: z.string().trim().min(1).max(120),
    gstin: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^([0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z])?$/, 'Enter a valid 15-character GSTIN'),
    address: z.string().trim().max(400),
    state: z.string().trim().max(60),
    state_code: z.string().trim().regex(/^([0-9]{2})?$/, 'Two digits, e.g. 32'),
    phone: z.string().trim().max(40),
    email: z.string().trim().max(120),
  }),
  company_bank_details: z.object({
    account_name: z.string().trim().max(120),
    bank_name: z.string().trim().max(120),
    account_number: z.string().trim().max(40),
    ifsc: z.string().trim().toUpperCase().regex(/^([A-Z]{4}0[A-Z0-9]{6})?$/, 'Enter a valid IFSC'),
    branch: z.string().trim().max(120),
    upi_id: z.string().trim().max(80),
  }),
  quotation_disclaimer: z.string().trim().min(1).max(500),
  pi_terms: z.string().trim().max(3000),
});
export type SettingsInput = z.input<typeof settingsSchema>;

const discountPct = z.number({ error: 'Enter a number from 0 to 100' }).min(0, 'Enter a number from 0 to 100').max(100, 'Enter a number from 0 to 100');

/** The discount limits (`app_settings.discount_caps`, owner only). */
export const discountCapsSchema = z
  .strictObject({ sales_max_pct: discountPct, manager_max_pct: discountPct })
  .refine((c) => c.manager_max_pct >= c.sales_max_pct, { path: ['manager_max_pct'], message: 'The manager limit cannot be below the sales limit' });
export type DiscountCapsInput = z.input<typeof discountCapsSchema>;

/** Graphics submitting a new person (submit_staff_request, 028): no account exists until their manager approves. */
export const staffRequestSchema = z
  .strictObject({
    id: z.string().uuid(),
    employee_code: employeeSchema.shape.employee_code,
    full_name: employeeSchema.shape.full_name,
    designation: z.string().trim().max(60).default(''),
    organisation: z.enum(ORGANISATIONS, { error: 'Choose the organisation' }),
    target_manager_id: z.string({ error: 'Choose a reporting manager' }).uuid('Choose a reporting manager'),
    target_role: z.enum(REQUEST_ROLES, { error: 'Choose a role' }),
    phone: mobile,
    show_phone_on_card: z.boolean(),
    avatar_path: z.string().max(80),
  })
  .refine((r) => r.avatar_path === `requests/${r.id}.webp`, { path: ['avatar_path'], message: 'Add the ID photo' });
export type StaffRequestInput = z.input<typeof staffRequestSchema>;

/** The manager's side: role, switches and the starting password. Everything else comes from the stored request. */
export const approveStaffRequestSchema = z.strictObject({
  id: z.string().uuid(),
  role: z.enum(REQUEST_ROLES, { error: 'Choose a role' }),
  password,
  permissions: permissionsSchema,
});

export const rejectStaffRequestSchema = z.strictObject({ id: z.string().uuid(), note: z.string().trim().max(500, 'At most 500 characters').default('') });
