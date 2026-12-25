import { password } from '@/lib/validation/employee';

/**
 * Pure, client- and server-safe helpers for staff password resets (`/team` and `/admin/employees`).
 * Keeps temporary password generation, outer-whitespace sanitization, live checks, and Supabase Auth
 * error mapping in one place so both UI and Server Actions agree byte for byte.
 */

export type AuthResetErrorLike = {
  code?: string | null;
  message?: string | null;
  status?: number | null;
  name?: string | null;
} | null | undefined;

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

/** Live rule status for the inline password reset hint (evaluated on the trimmed value). */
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

/**
 * Maps Supabase Auth errors from `auth.admin.updateUserById(id, { password })` to plain, accurate
 * user-facing sentences. Logs the real Auth error server-side and never leaks raw engine text.
 */
export function authResetMessage(error: AuthResetErrorLike): string {
  console.error('[staff] reset password', {
    code: error?.code ?? null,
    status: error?.status ?? null,
    name: error?.name ?? null,
    message: error?.message ?? '',
  });

  const code = (error?.code ?? '').trim().toLowerCase();
  const name = (error?.name ?? '').trim();
  const msg = (error?.message ?? '').trim();

  if (
    code === 'weak_password' ||
    name === 'AuthWeakPasswordError' ||
    /weak[_\s-]?password|password.*(too\s+weak|too\s+short|at\s+least|strength|pwned|leaked|easy\s+to\s+guess)/i.test(msg)
  ) {
    return 'Choose a stronger password (at least 8 characters with letters and numbers).';
  }

  if (
    code === 'same_password' ||
    /same[_\s-]?password|different\s+from\s+(the\s+|your\s+)?(old|current|previous)|new\s+password\s+should\s+be\s+different/i.test(msg)
  ) {
    return 'Enter a different password from their current one.';
  }

  if (code === 'user_not_found' || error?.status === 404 || /user\s+not\s+found/i.test(msg)) {
    return 'This staff login was not found in authentication. Ask the owner to check the account.';
  }

  return 'Could not update the password right now. Please try again.';
}

/**
 * Easy-to-read, easy-to-type 4-letter prefixes with zero ambiguous characters (no O, o, 0, I, i, L, l, 1).
 */
const TEMP_PREFIXES = [
  'Furn',
  'Teak',
  'Desk',
  'Aura',
  'Sage',
  'Sand',
  'Warm',
  'Arch',
  'Jade',
  'Mesa',
  'Peak',
  'Pure',
  'Reed',
  'Veda',
  'Wave',
  'Zest',
  'Bark',
  'Dune',
  'Fern',
  'Haze',
  'Nave',
  'Pave',
  'Raft',
  'Reef',
  'Seam',
  'Tarn',
  'Vane',
  'Wren',
  'Yarn',
  'Cape',
  'Gaze',
  'Rave',
] as const;

const TEMP_DIGITS = '23456789'; // excludes 0 and 1

function randomInt(maxExclusive: number): number {
  if (typeof globalThis.crypto?.getRandomValues === 'function') {
    const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
    const buf = new Uint32Array(1);
    let n = 0;
    do {
      globalThis.crypto.getRandomValues(buf);
      n = buf[0] ?? 0;
    } while (n >= limit);
    return n % maxExclusive;
  }
  return Math.floor(Math.random() * maxExclusive);
}

/**
 * Generates a clean, easy-to-say temporary password (e.g. `Teak@73952`):
 * 10 chars, uppercase + lowercase + `@` + 5 digits, zero ambiguous `O/o/0/I/i/L/l/1`, no whitespace.
 */
export function generateTemporaryPassword(): string {
  const prefix = TEMP_PREFIXES[randomInt(TEMP_PREFIXES.length)];
  let digits = '';
  for (let i = 0; i < 5; i += 1) {
    digits += TEMP_DIGITS[randomInt(TEMP_DIGITS.length)];
  }
  return `${prefix}@${digits}`;
}
