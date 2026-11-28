import { z } from 'zod';
import { EMPLOYEE_CODE_RE } from '@/lib/auth/employee';
import { INTERNAL_ROLES } from '@/lib/types';

export const password = z
  .string()
  .min(8, 'At least 8 characters')
  .max(72, 'At most 72 characters')
  .regex(/[A-Za-z]/, 'Include a letter')
  .regex(/[0-9]/, 'Include a number');

export const employeeSchema = z.object({
  employee_code: z.string().trim().toUpperCase().regex(EMPLOYEE_CODE_RE, 'Like EMP-014 (letters, numbers, dash)'),
  full_name: z.string().trim().min(2, 'Enter the full name').max(100),
  phone: z
    .string()
    .trim()
    .regex(/^([6-9][0-9]{9})?$/, '10-digit mobile number')
    .default(''),
  designation: z.string().trim().max(60).default(''),
  department: z.string().trim().max(60).default(''),
  role: z.enum(INTERNAL_ROLES, { error: 'Choose a role' }),
  password,
});
export type EmployeeInput = z.input<typeof employeeSchema>;

export const settingsSchema = z.object({
  default_advance_discount_rate: z.number().min(0).max(50),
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
