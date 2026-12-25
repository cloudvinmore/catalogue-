/**
 * Pure, client- and server-safe helpers for live password strength evaluation, common/breached
 * password detection, readable temporary password suggestions, and Supabase Auth password error
 * formatting across all INDFURN password-setting flows.
 */

export type PasswordStrengthLevel = 'empty' | 'weak' | 'fair' | 'strong';

export type PasswordStrengthResult = {
  level: PasswordStrengthLevel;
  label: string;
  hint: string | null;
  isCommon: boolean;
};

export type AuthPasswordErrorLike =
  | {
      code?: string | null;
      message?: string | null;
      status?: number | null;
      name?: string | null;
    }
  | null
  | undefined;

export const COMMON_PASSWORD_HINT =
  'Common passwords are not accepted. Add a unique word, symbol, or random numbers.';

const COMMON_EXACT = new Set([
  'password',
  'password1',
  'password12',
  'password123',
  'password1234',
  'password@123',
  'pass123',
  'pass1234',
  'pass@123',
  'pass@1234',
  'pass@12345',
  'passwd123',
  'p@ssword',
  'p@ssword1',
  'p@ssw0rd',
  'p@ssw0rd1',
  'p@ss123',
  'p@ss@123',
  'admin123',
  'admin1234',
  'admin@123',
  'admin@1234',
  'admin@2025',
  'admin@2026',
  'welcome1',
  'welcome12',
  'welcome123',
  'welcome@123',
  'indfurn123',
  'indfurn@123',
  'indfurn1234',
  'indfurn@1234',
  'indfurn@2025',
  'indfurn@2026',
  'vinmore123',
  'vinmore@123',
  'qwerty',
  'qwerty12',
  'qwerty123',
  'qwerty1234',
  'qwerty@123',
  'qwertyuiop',
  'asdfgh',
  'asdfgh123',
  'asdf1234',
  'qwer1234',
  'zxcvbn',
  'zxcvbn123',
  '1q2w3e4r',
  '1qaz2wsx',
  'zaq12wsx',
  'qazwsxedc',
  'a1b2c3d4',
  'abcd1234',
  'abc12345',
  'abc@1234',
  'abcdef12',
  'letmein',
  'letmein123',
  'iloveyou',
  'iloveyou1',
  '123456',
  '1234567',
  '12345678',
  '123456789',
  '1234567890',
  '01234567',
  '012345678',
  '0123456789',
  '98765432',
  '987654321',
  '87654321',
  '11111111',
  '00000000',
  '11223344',
  '12341234',
  '12121212',
  'changeme',
  'changeme1',
  'changeme123',
  'test1234',
  'test@123',
  'test@1234',
  'staff123',
  'staff@123',
  'dealer123',
  'dealer@123',
  'manager123',
  'manager@123',
  'owner123',
  'owner@123',
  'guest123',
  'demo1234',
]);

/** Predictable root words paired with only simple separators/digits (e.g. `Pass@123`, `Indfurn@2026`, `Admin#1234`). */
const COMMON_WORD_RE =
  /^(?:pass(?:word|wd)?|admin(?:istrator)?|welcome|indfurn|vinmore|vesla|wonderwud|wonderwood|qwerty|asdfgh|zxcvbn|letmein|iloveyou|sunshine|princess|football|baseball|dragon|monkey|master|shadow|superman|batman|trustno|abc|abcd|abcdef|test|tester|testing|demo|guest|user|staff|manager|owner|dealer|partner|sales|office|showroom|furniture|india|kerala|kochi|calicut|thrissur|changeme|default|temp|temporary|login|signin|secret|access|company|hello|world|system|root|support|accounts|warehouse|dispatch|service)[!@#$%^&*._\-]*\d{0,4}[!@#$%^&*._\-]*$/i;

/** Reversed simple digit prefix + common root word (e.g. `1234@pass`, `123admin`). */
const REVERSED_COMMON_WORD_RE =
  /^[!@#$%^&*._\-]*\d{1,4}[!@#$%^&*._\-]*(?:pass(?:word|wd)?|admin|welcome|indfurn|vinmore|qwerty|letmein|test|staff|dealer|manager|owner|demo|abcd)[!@#$%^&*._\-]*$/i;

const KEYBOARD_RUNS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'poiuytrewq', 'lkjhgfdsa', 'mnbvcxz'];

function normalizeLeet(input: string): string {
  return input
    .toLowerCase()
    .replace(/@/g, 'a')
    .replace(/0/g, 'o')
    .replace(/1/g, 'i')
    .replace(/3/g, 'e')
    .replace(/\$/g, 's')
    .replace(/!/g, 'i');
}

function hasConsecutiveCodeRun(text: string, minRun: number): boolean {
  if (text.length < minRun) return false;
  let asc = 1;
  let desc = 1;
  for (let i = 1; i < text.length; i += 1) {
    const prev = text.charCodeAt(i - 1);
    const curr = text.charCodeAt(i);
    const sameClass =
      (prev >= 48 && prev <= 57 && curr >= 48 && curr <= 57) ||
      (prev >= 97 && prev <= 122 && curr >= 97 && curr <= 122);
    if (sameClass && curr === prev + 1) {
      asc += 1;
      desc = 1;
    } else if (sameClass && curr === prev - 1) {
      desc += 1;
      asc = 1;
    } else {
      asc = 1;
      desc = 1;
    }
    if (asc >= minRun || desc >= minRun) return true;
  }
  return false;
}

function hasKeyboardRun(lower: string, minRun: number): boolean {
  if (lower.length < minRun) return false;
  for (const row of KEYBOARD_RUNS) {
    for (let i = 0; i <= row.length - minRun; i += 1) {
      if (lower.includes(row.slice(i, i + minRun))) return true;
    }
  }
  return false;
}

/** Detects passwords made purely of two trivial 4-char runs (e.g. `abcd1234`, `qwer1234`, `1234abcd`). */
function isTwoTrivialRuns(lower: string): boolean {
  const letters = lower.replace(/[^a-z]/g, '');
  const digits = lower.replace(/[^0-9]/g, '');
  if (letters.length + digits.length !== lower.length) return false;
  if (letters.length < 4 || digits.length < 4) return false;
  const letterSequential = hasConsecutiveCodeRun(letters, 4) || hasKeyboardRun(letters, 4);
  const digitSequential = hasConsecutiveCodeRun(digits, 4);
  return letterSequential && digitSequential && letters.length <= 6 && digits.length <= 6;
}

/** Returns true when a password matches obvious breached, common, repeated, or sequential patterns. */
export function isCommonPassword(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed.length < 5) return false;
  const lower = trimmed.toLowerCase();

  // Simple 5+ sequential runs like 12345 / 01234 / abcde / 54321
  if (hasConsecutiveCodeRun(lower, 5)) return true;
  // Keyboard walks of 5+ chars like qwerty / asdfg / zxcvb
  if (hasKeyboardRun(lower, 5)) return true;

  if (trimmed.length < 6) return false;

  if (COMMON_EXACT.has(lower)) return true;
  if (COMMON_WORD_RE.test(lower) || REVERSED_COMMON_WORD_RE.test(lower)) return true;

  // Compact alphanumeric check for separator-sprinkled variants like p.a.s.s.123 or pass_123
  const compact = lower.replace(/[\s._\-@!$#*]+/g, '');
  if (compact.length >= 6 && (COMMON_EXACT.has(compact) || COMMON_WORD_RE.test(compact))) return true;

  // Leetspeak variants of high-frequency breached words (e.g. P@ssw0rd, Adm1n@123, W3lc0me123)
  const leet = normalizeLeet(trimmed).replace(/[\s._\-]+/g, '');
  if (/^(?:password|passwd|pass|admin|welcome|qwerty|letmein|indfurn)[a-z0-9]{0,4}$/.test(leet) && leet.length <= 14) {
    if (/(?:password|passwd|admin|welcome|qwerty|letmein|indfurn)/.test(leet) || /^pass\d{1,4}$/.test(lower.replace(/[@._\-]/g, ''))) {
      return true;
    }
  }

  // Repeated characters (e.g. aaaa1111, 11111111) or repeated short chunks (e.g. abababab, 12121212)
  if (/(.)\1{3,}/.test(lower)) return true;
  if (/^(.{1,3})\1{2,}$/.test(lower)) return true;
  if (new Set(lower).size <= 2) return true;

  // Combined 4-char letter run + 4-char digit run (e.g. abcd1234, qwer1234)
  if (isTwoTrivialRuns(lower)) return true;

  return false;
}

/**
 * Evaluates password strength for live inline feedback across both temporary (8-char) and
 * personal (10-char) password screens.
 */
export function evaluatePasswordStrength(value: string, minLength: 8 | 10 = 8): PasswordStrengthResult {
  if (value.length === 0) {
    return { level: 'empty', label: '', hint: null, isCommon: false };
  }

  const effective = minLength === 8 ? value.trim() : value;

  if (effective.length > 72) {
    return { level: 'weak', label: 'Weak', hint: 'Use at most 72 characters.', isCommon: false };
  }

  if (isCommonPassword(value)) {
    return {
      level: 'weak',
      label: 'Too common',
      hint: COMMON_PASSWORD_HINT,
      isCommon: true,
    };
  }

  const meetsLength = effective.length >= minLength;
  const hasLetter = /[A-Za-z]/.test(effective);
  const hasNumber = /\d/.test(effective);

  if (!meetsLength || !hasLetter || !hasNumber) {
    let hint: string;
    if (!meetsLength && !hasLetter && !hasNumber) {
      hint = `Use at least ${minLength} characters with a letter and a number.`;
    } else if (!meetsLength && !hasLetter) {
      hint = `Use at least ${minLength} characters and include a letter.`;
    } else if (!meetsLength && !hasNumber) {
      hint = `Use at least ${minLength} characters and include a number.`;
    } else if (!meetsLength) {
      hint = `Use at least ${minLength} characters.`;
    } else if (!hasLetter) {
      hint = 'Include at least one letter.';
    } else {
      hint = 'Include at least one number.';
    }
    return { level: 'weak', label: 'Weak', hint, isCommon: false };
  }

  const hasUpper = /[A-Z]/.test(effective);
  const hasLower = /[a-z]/.test(effective);
  const hasSymbol = /[^A-Za-z0-9]/.test(effective);
  const variety = Number(hasUpper) + Number(hasLower) + Number(hasNumber) + Number(hasSymbol);
  const uniqueChars = new Set(effective).size;

  if (effective.length >= 10 && variety >= 3 && (hasSymbol || (hasUpper && hasLower)) && uniqueChars >= 6) {
    return { level: 'strong', label: 'Strong', hint: null, isCommon: false };
  }

  return { level: 'fair', label: 'Good', hint: null, isCommon: false };
}

/**
 * Formats Supabase Auth password errors into formal, plain INDFURN sentences while logging the raw
 * Auth error server-side. Never exposes raw GoTrue/PostgREST/engine text to users.
 */
export function formatAuthPasswordError(
  error: AuthPasswordErrorLike,
  mode: 'reset' | 'self',
  context?: string,
): string {
  console.error(`[auth-password:${context ?? mode}]`, {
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
    /\bweak\b|weak[_\s-]?password|easy\s+to\s+guess|leaked|pwned|data\s+breach|too\s+short|password\s+should\s+be\s+at\s+least|strength/i.test(msg)
  ) {
    return mode === 'reset'
      ? 'This password is too common or easy to guess. Use Suggest or enter a stronger password.'
      : 'This password is too common or easy to guess. Choose a stronger, more unique password.';
  }

  if (
    code === 'same_password' ||
    /same[_\s-]?password|different\s+from\s+(the\s+|your\s+)?(old|current|previous|recent)|new\s+password\s+should\s+be\s+different|should\s+be\s+different|same\s+(as\s+)?(your\s+|the\s+)?(old|current|previous)/i.test(msg)
  ) {
    return 'Choose a password different from your recent one.';
  }

  if (
    mode === 'reset' &&
    (code === 'user_not_found' || error?.status === 404 || /user\s+not\s+found/i.test(msg))
  ) {
    return 'This staff account could not be found in sign-in records. Contact the owner.';
  }

  return 'Unable to update the password right now. Please try again.';
}

/** Unambiguous alphabets (zero O/o/0/I/i/L/l/1, zero whitespace). */
const UPPER_SAFE = 'ABCDEFGHJKMNPQRSTUVWXYZ';
/** Consonants only for middle letters so random combos stay readable and never spell common/offensive words. */
const LOWER_SAFE = 'bcdfghjkmnpqrstvwxz';
const SYMBOL_SAFE = '#@%&';
const DIGIT_SAFE = '23456789';

function cryptoRandomInt(maxExclusive: number): number {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Secure random generator is unavailable.');
  }
  const limit = Math.floor(0x100000000 / maxExclusive) * maxExclusive;
  const buf = new Uint32Array(1);
  let n = 0;
  do {
    cryptoObj.getRandomValues(buf);
    n = buf[0] ?? 0;
  } while (n >= limit);
  return n % maxExclusive;
}

function pickChar(alphabet: string): string {
  return alphabet[cryptoRandomInt(alphabet.length)]!;
}

/**
 * Generates a cryptographically random 10-character readable temporary password (e.g. `Krmn#7482W`)
 * with zero ambiguous characters (`O/o/0/I/i/L/l/1`), guaranteed to satisfy our schemas and pass
 * Supabase's weak/leaked-password check.
 */
export function suggestTemporaryPassword(): string {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const first = pickChar(UPPER_SAFE);
    const mid = pickChar(LOWER_SAFE) + pickChar(LOWER_SAFE) + pickChar(LOWER_SAFE);
    const symbol = pickChar(SYMBOL_SAFE);
    const digits = pickChar(DIGIT_SAFE) + pickChar(DIGIT_SAFE) + pickChar(DIGIT_SAFE) + pickChar(DIGIT_SAFE);
    const last = pickChar(UPPER_SAFE);
    const candidate = `${first}${mid}${symbol}${digits}${last}`;

    // Skip trivial digit runs or repeats like 7777 / 2345 / 5432
    if (/(.)\1\1/.test(digits) || hasConsecutiveCodeRun(digits, 3)) continue;
    if (evaluatePasswordStrength(candidate, 10).level === 'strong') return candidate;
  }
  // Fallback (statistically unreachable within 20 tries)
  return `${pickChar(UPPER_SAFE)}${pickChar(LOWER_SAFE)}${pickChar(LOWER_SAFE)}${pickChar(LOWER_SAFE)}#${pickChar(DIGIT_SAFE)}${pickChar(DIGIT_SAFE)}${pickChar(DIGIT_SAFE)}${pickChar(DIGIT_SAFE)}${pickChar(UPPER_SAFE)}`;
}
