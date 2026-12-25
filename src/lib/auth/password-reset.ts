import { password } from '@/lib/validation/employee';
import {
  formatAuthPasswordError,
  suggestTemporaryPassword,
  type AuthPasswordErrorLike,
} from '@/lib/auth/password-strength';

/**
 * Pure, client- and server-safe helpers for staff temporary password resets (`/team` and `/admin/employees`).
 * Delegates Auth error mapping and temporary password generation to `@/lib/auth/password-strength`.
 */

export type AuthResetErrorLike = AuthPasswordErrorLike;

export type ParsedResetPassword =
  | { ok: true; password: string }
  | { ok: false; error: string };

/** Trims accidental leading/trailing whitespace (common with phone keyboards and copy-paste). */
export function sanitizeResetPassword(raw: unknown): string {
  return typeof raw === 'string' ? raw.trim() : '';
}

/** True when the typed/pasted value has outer spaces that will be trimmed on save. */
export function hasOuterWhitespace(raw: string): boolean {
  return raw.length > 0 && raw !== raw.trim();
}

/** Sanitizes outer whitespace first, then validates against the canonical staff password schema. */
export function parseResetPassword(raw: unknown): ParsedResetPassword {
  const cleaned = sanitizeResetPassword(raw);
  const parsed = password.safeParse(cleaned);
  if (!parsed.success) {
    return {
      ok: false,
      error: parsed.error.issues[0]?.message ?? 'Choose a stronger password (at least 8 characters with letters and numbers).',
    };
  }
  return { ok: true, password: parsed.data };
}

/** Live rule status for the staff password reset rules (evaluated on the trimmed value). */
export function resetPasswordChecks(raw: string): {
  minLength: boolean;
  hasLetter: boolean;
  hasNumber: boolean;
  outerSpace: boolean;
  allMet: boolean;
} {
  const trimmed = sanitizeResetPassword(raw);
  const minLength = trimmed.length >= 8 && trimmed.length <= 72;
  const hasLetter = /[A-Za-z]/.test(trimmed);
  const hasNumber = /[0-9]/.test(trimmed);
  return {
    minLength,
    hasLetter,
    hasNumber,
    outerSpace: hasOuterWhitespace(raw),
    allMet: minLength && hasLetter && hasNumber,
  };
}

/** Maps Supabase Auth reset errors using the shared `formatAuthPasswordError` helper. */
export function authResetMessage(error: AuthResetErrorLike): string {
  return formatAuthPasswordError(error, 'reset', 'staff-reset');
}

/** Alias to the shared cryptographically random temporary password generator. */
export function generateTemporaryPassword(): string {
  return suggestTemporaryPassword();
}
