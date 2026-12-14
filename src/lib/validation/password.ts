import { z } from 'zod';

/** What a change-your-own-password action answers (staff /account and the dealer's). */
export type OwnPasswordState = { error?: string; field?: 'current'; done?: boolean };

/** A password a person chooses for themselves (the temporary ones have the looser staff-form rule). */
export const newPasswordSchema = z
  .object({
    password: z
      .string()
      .min(10, 'Use at least 10 characters')
      .max(72, 'Use at most 72 characters')
      .regex(/[A-Za-z]/, 'Add at least one letter')
      .regex(/\d/, 'Add at least one number'),
    confirm: z.string(),
  })
  .refine((v) => v.password === v.confirm, { path: ['confirm'], message: 'The two passwords do not match. Type the same password in both boxes.' });

/** The same rules as newPasswordSchema, one by one, for the live ticks on the activation screen. */
export const passwordChecks = (password: string, confirm: string): { label: string; met: boolean }[] => [
  { label: 'At least 10 characters', met: password.length >= 10 && password.length <= 72 },
  { label: 'A letter and a number', met: /[A-Za-z]/.test(password) && /\d/.test(password) },
  { label: 'Both passwords match', met: confirm.length > 0 && password === confirm },
];
