import { z } from 'zod';
import { GSTIN_RE } from '@/lib/gst/types';
import { SEGMENTS, SESSION_BRANDS } from '@/lib/customer-shared';
import { normalizePhone } from '@/lib/validation/employee';

/** Required 10-digit mobile: spaces, hyphens, +91 and a leading 0 are stripped first. */
export const requiredMobile = z
  .string()
  .transform((v) => normalizePhone(v.trim()))
  .pipe(z.string().regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit mobile number'));

export const optionalMobile = z
  .string()
  .default('')
  .transform((v) => normalizePhone(v.trim()))
  .pipe(z.string().regex(/^([6-9][0-9]{9})?$/, 'Enter a 10-digit mobile number'));

export const gstinField = z
  .string()
  .trim()
  .toUpperCase()
  .refine((v) => GSTIN_RE.test(v), 'A GSTIN has 15 characters, like 32AABCH1234A1Z5');

export const optionalGstin = z
  .string()
  .default('')
  .transform((v) => v.trim().toUpperCase())
  .refine((v) => v === '' || GSTIN_RE.test(v), 'A GSTIN has 15 characters, like 32AABCH1234A1Z5');

const cardPath = z.string().max(200).default('');

/** The onboarding form, in the order staff fill it. No email field, by design. */
export const onboardingSchema = z
  .object({
    full_name: z.string().trim().min(2, 'Enter the name').max(100),
    mobile_number: requiredMobile,
    whatsapp_same: z.boolean().default(true),
    whatsapp_number: optionalMobile,
    business_name: z.string().trim().max(150).default(''),
    segment: z.enum(SEGMENTS, { error: 'Choose a customer type' }),
    gstin: optionalGstin,
    billing_address: z.string().trim().max(500).default(''),
    shipping_same: z.boolean().default(true),
    shipping_address: z.string().trim().max(500).default(''),
    assigned_salesman_id: z.union([z.string().uuid(), z.literal('')]).default(''),
    card_front_url: cardPath,
    card_back_url: cardPath,
    brand: z.enum(SESSION_BRANDS, { error: 'Choose which brand to show' }),
  })
  .refine((v) => v.whatsapp_same || v.whatsapp_number !== '', { path: ['whatsapp_number'], message: 'Enter the WhatsApp number' });
export type OnboardingInput = z.input<typeof onboardingSchema>;

export const lookupSchema = z.object({
  gstin: z.string().trim().toUpperCase().optional(),
  mobile: z.string().trim().max(30).optional(),
});

/** visiting-cards/cards/<uploader uid>/<uuid>-front|back.webp (the same rule as the storage policy). */
export const cardPathFor = (uid: string) => new RegExp(`^cards/${uid}/[0-9a-f-]{36}-(front|back)\\.webp$`);
