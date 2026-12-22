import { z } from 'zod';
import { GSTIN_RE } from '@/lib/gst/types';
import { SEGMENTS, SESSION_BRANDS, VISIT_CHANNELS } from '@/lib/customer-shared';
import { normalizePhone } from '@/lib/validation/employee';

/** Required 10-digit mobile: spaces, hyphens, +91 and a leading 0 are stripped first. */
export const requiredMobile = z
  .string()
  .transform((v) => normalizePhone(v.trim()))
  .pipe(z.string().regex(/^[6-9][0-9]{9}$/, 'Enter a 10-digit Indian mobile starting with 6–9 (spaces and +91 are fine)'));

export const optionalMobile = z
  .string()
  .default('')
  .transform((v) => normalizePhone(v.trim()))
  .pipe(z.string().regex(/^([6-9][0-9]{9})?$/, 'Enter a 10-digit Indian mobile starting with 6–9 (spaces and +91 are fine)'));

export const gstinField = z
  .string()
  .trim()
  .toUpperCase()
  .refine((v) => GSTIN_RE.test(v), 'GSTIN must be 15 characters (e.g. 32ABCDE1234F1Z5): 2-digit state code, PAN, then 3 more');

export const optionalGstin = z
  .string()
  .default('')
  .transform((v) => v.trim().toUpperCase())
  .refine((v) => v === '' || GSTIN_RE.test(v), 'GSTIN must be 15 characters (e.g. 32ABCDE1234F1Z5): 2-digit state code, PAN, then 3 more');

const cardPath = z.string().max(200).default('');

/** The onboarding form, in the order staff fill it. No email field, by design. */
export const onboardingSchema = z
  .object({
    full_name: z.string().trim().min(2, 'Enter the customer’s name (at least 2 letters)').max(100),
    mobile_number: requiredMobile,
    whatsapp_same: z.boolean().default(true),
    whatsapp_number: optionalMobile,
    business_name: z.string().trim().max(150).default(''),
    segment: z.enum(SEGMENTS, { error: 'Choose a customer type: B2B, retail or architect' }),
    gstin: optionalGstin,
    billing_address: z.string().trim().max(500).default(''),
    shipping_same: z.boolean().default(true),
    shipping_address: z.string().trim().max(500).default(''),
    assigned_salesman_id: z.union([z.string().uuid(), z.literal('')]).default(''),
    card_front_url: cardPath,
    card_back_url: cardPath,
    brand: z.enum(SESSION_BRANDS, { error: 'Choose which brand to show' }),
    channel: z.enum(VISIT_CHANNELS).default('SHOWROOM'),
  })
  .refine((v) => v.whatsapp_same || v.whatsapp_number !== '', { path: ['whatsapp_number'], message: 'Enter the WhatsApp number, or select “same as mobile”' });
export type OnboardingInput = z.input<typeof onboardingSchema>;

/** The 30-second capture (expo stand, phone call): just enough to find them again; the profile is completed later. */
export const quickCustomerSchema = z.object({
  full_name: z.string().trim().min(2, 'Enter the customer’s name (at least 2 letters)').max(80),
  mobile_number: requiredMobile,
  segment: z.enum(SEGMENTS, { error: 'Choose a customer type: B2B, retail or architect' }),
  business_name: z.string().trim().max(150).default(''),
  brand: z.enum(SESSION_BRANDS).default('BOTH'),
  note: z.string().trim().max(200, 'Keep the note under 200 characters').default(''),
  channel: z.enum(VISIT_CHANNELS).default('EXPO'),
  profile_complete: z.literal(false),
});

/** "Complete profile": everything the quick capture left out. */
export const completeProfileSchema = z.object({
  whatsapp_number: optionalMobile,
  business_name: z.string().trim().max(150).default(''),
  gstin: optionalGstin,
  billing_address: z.string().trim().max(500).default(''),
  shipping_same: z.boolean().default(true),
  shipping_address: z.string().trim().max(500).default(''),
  assigned_salesman_id: z.union([z.string().uuid(), z.literal('')]).default(''),
  card_front_url: cardPath,
  card_back_url: cardPath,
});
export type CompleteProfileInput = z.input<typeof completeProfileSchema>;

/** "Edit details" on a saved customer. The customer type is not editable: it decides which prices they may see. */
export const editCustomerSchema = completeProfileSchema.omit({ card_front_url: true, card_back_url: true }).extend({
  full_name: z.string().trim().min(2, 'Enter the customer’s name (at least 2 letters)').max(100),
  mobile_number: requiredMobile,
});

export const lookupSchema = z.object({
  gstin: z.string().trim().toUpperCase().optional(),
  mobile: z.string().trim().max(30).optional(),
});

/** visiting-cards/cards/<uploader uid>/<uuid>-front|back.webp (the same rule as the storage policy). */
export const cardPathFor = (uid: string) => new RegExp(`^cards/${uid}/[0-9a-f-]{36}-(front|back)\\.webp$`);
