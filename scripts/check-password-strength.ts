/**
 * Pure offline verification for Live Password Strength, Common-Password Guard,
 * Suggested Temporary Passwords, and Supabase Auth Error Mapping (zero DB / Cloud access).
 *
 * Usage:
 *   npx tsx scripts/check-password-strength.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  COMMON_PASSWORD_HINT,
  evaluatePasswordStrength,
  formatAuthPasswordError,
  suggestTemporaryPassword,
} from '../src/lib/auth/password-strength';
import { password as staffPasswordSchema } from '../src/lib/validation/employee';
import { newPasswordSchema } from '../src/lib/validation/password';

let passed = 0;
function test(name: string, fn: () => void) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    console.error(`  FAIL  ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('\nChecking Password Strength & Auth Error Guard invariants...\n');

test('Common and weak patterns are immediately flagged as Too common (isCommon: true, level: weak)', () => {
  const commonSamples = [
    'pass@123',
    'Pass@123',
    'PASS@123',
    '  pass@123  ',
    'password',
    'Password123',
    'admin@123',
    'Admin@1234',
    'welcome123',
    'indfurn123',
    'Indfurn@2026',
    'qwerty',
    'qwerty123',
    '12345678',
    'abc123',
    'abcd1234',
    'aaaa1111',
    'abc12345',
    'xyz01234',
    'P@ssw0rd',
  ];

  for (const sample of commonSamples) {
    for (const minLength of [8, 10] as const) {
      const res = evaluatePasswordStrength(sample, minLength);
      assert.equal(res.isCommon, true, `Expected "${sample}" (min ${minLength}) to be flagged as common`);
      assert.equal(res.level, 'weak', `Expected "${sample}" (min ${minLength}) level to be weak`);
      assert.equal(res.label, 'Too common', `Expected "${sample}" (min ${minLength}) label to be "Too common"`);
      assert.equal(res.hint, COMMON_PASSWORD_HINT, `Expected "${sample}" hint to match COMMON_PASSWORD_HINT`);
    }
  }
});

test('Empty, weak, fair (Good), and strong passwords evaluate accurately for 8-char and 10-char modes', () => {
  assert.deepEqual(evaluatePasswordStrength('', 8), { level: 'empty', label: '', hint: null, isCommon: false });
  assert.deepEqual(evaluatePasswordStrength('', 10), { level: 'empty', label: '', hint: null, isCommon: false });

  // Too short / missing classes (non-common)
  const short8 = evaluatePasswordStrength('krm94z', 8);
  assert.equal(short8.level, 'weak');
  assert.equal(short8.label, 'Weak');
  assert.equal(short8.isCommon, false);
  assert.ok(short8.hint?.includes('8'));

  const short10 = evaluatePasswordStrength('Desk#948', 10);
  assert.equal(short10.level, 'weak');
  assert.equal(short10.label, 'Weak');
  assert.equal(short10.isCommon, false);
  assert.ok(short10.hint?.includes('10'));

  const noNumber = evaluatePasswordStrength('ShowroomKey', 10);
  assert.equal(noNumber.level, 'weak');
  assert.equal(noNumber.isCommon, false);
  assert.ok(noNumber.hint?.toLowerCase().includes('number'));

  const noLetter = evaluatePasswordStrength('9482736194', 10);
  assert.equal(noLetter.level, 'weak');
  assert.equal(noLetter.isCommon, false);
  assert.ok(noLetter.hint?.toLowerCase().includes('letter'));

  // Valid basic -> fair ("Good")
  const good8 = evaluatePasswordStrength('desk9248', 8);
  assert.deepEqual(good8, { level: 'fair', label: 'Good', hint: null, isCommon: false });

  const good10 = evaluatePasswordStrength('teakchair92', 10);
  assert.deepEqual(good10, { level: 'fair', label: 'Good', hint: null, isCommon: false });

  // Strong passwords
  for (const strongSample of ['Indf#7492K', 'Krmn#7482W', 'Teak@73952', 'VelaChair#84']) {
    for (const minLength of [8, 10] as const) {
      const res = evaluatePasswordStrength(strongSample, minLength);
      assert.deepEqual(
        res,
        { level: 'strong', label: 'Strong', hint: null, isCommon: false },
        `Expected "${strongSample}" (min ${minLength}) to evaluate as strong`,
      );
    }
  }
});

test('suggestTemporaryPassword() produces 100/100 strong 10-char passwords with zero ambiguous chars', () => {
  const ambiguous = /[Oo0IilL1]/;
  const seen = new Set<string>();

  for (let i = 0; i < 100; i += 1) {
    const pw = suggestTemporaryPassword();
    assert.equal(pw.length, 10, `Expected 10-char password, got ${pw.length} ("${pw}")`);
    assert.equal(pw, pw.trim(), `Password must have no outer spaces: "${pw}"`);
    assert.equal(/\s/.test(pw), false, `Password must contain no whitespace: "${pw}"`);
    assert.equal(ambiguous.test(pw), false, `Password must avoid ambiguous O/0/I/l/1 chars: "${pw}"`);
    assert.equal(staffPasswordSchema.safeParse(pw).success, true, `Staff Zod schema rejected "${pw}"`);
    assert.equal(newPasswordSchema.safeParse({ password: pw, confirm: pw }).success, true, `Self Zod schema rejected "${pw}"`);
    assert.equal(evaluatePasswordStrength(pw, 8).level, 'strong', `Expected "${pw}" to be strong (min 8)`);
    assert.equal(evaluatePasswordStrength(pw, 10).level, 'strong', `Expected "${pw}" to be strong (min 10)`);
    assert.equal(evaluatePasswordStrength(pw, 10).isCommon, false, `Expected "${pw}" not to be common`);
    seen.add(pw);
  }

  assert.ok(seen.size >= 98, `Expected unique suggestions, got only ${seen.size}/100`);
});

test('formatAuthPasswordError() maps Supabase weak/leaked, same, user_not_found, and unknown errors without leaking raw text', () => {
  const originalError = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => logged.push(args);

  try {
    const WEAK_RESET = 'This password is too common or easy to guess. Use Suggest or enter a stronger password.';
    const WEAK_SELF = 'This password is too common or easy to guess. Choose a stronger, more unique password.';
    const SAME = 'Choose a password different from your recent one.';
    const NOT_FOUND = 'This staff account could not be found in sign-in records. Contact the owner.';
    const FALLBACK = 'Unable to update the password right now. Please try again.';

    const supabaseWeakMessage = 'Password is known to be weak and easy to guess, please choose a different one.';
    assert.equal(formatAuthPasswordError({ message: supabaseWeakMessage }, 'reset'), WEAK_RESET);
    assert.equal(formatAuthPasswordError({ message: supabaseWeakMessage }, 'self'), WEAK_SELF);
    assert.equal(formatAuthPasswordError({ code: 'weak_password', message: 'Weak password' }, 'reset'), WEAK_RESET);
    assert.equal(formatAuthPasswordError({ code: 'weak_password', message: 'Weak password' }, 'self'), WEAK_SELF);
    assert.equal(formatAuthPasswordError({ name: 'AuthWeakPasswordError', message: 'Found in pwned list' }, 'self'), WEAK_SELF);
    assert.equal(formatAuthPasswordError({ message: 'Password appeared in a leaked database' }, 'reset'), WEAK_RESET);

    assert.equal(formatAuthPasswordError({ code: 'same_password', message: 'Same password' }, 'reset'), SAME);
    assert.equal(formatAuthPasswordError({ message: 'New password should be different from the old password.' }, 'self'), SAME);

    assert.equal(formatAuthPasswordError({ code: 'user_not_found', message: 'User not found' }, 'reset'), NOT_FOUND);
    assert.equal(formatAuthPasswordError({ status: 404, message: 'Not found' }, 'reset'), NOT_FOUND);
    // In self mode, 404 should never mention staff sign-in records
    assert.equal(formatAuthPasswordError({ code: 'user_not_found', message: 'User not found' }, 'self'), FALLBACK);

    const rawEngine = 'GoTrue internal error: dial tcp 10.0.0.12:5432 connection refused';
    const outReset = formatAuthPasswordError({ code: 'unexpected_failure', status: 500, message: rawEngine }, 'reset');
    const outSelf = formatAuthPasswordError({ code: 'unexpected_failure', status: 500, message: rawEngine }, 'self');
    assert.equal(outReset, FALLBACK);
    assert.equal(outSelf, FALLBACK);
    assert.equal(outReset.includes('GoTrue'), false);
    assert.equal(outSelf.includes('5432'), false);
    assert.equal(formatAuthPasswordError(null, 'self'), FALLBACK);
    assert.equal(formatAuthPasswordError(undefined, 'reset'), FALLBACK);

    assert.equal(logged.length, 15);
  } finally {
    console.error = originalError;
  }
});

test('All 6 password server actions, sign-in doors, and CLI reset script uphold security and UX invariants', () => {
  const actionFiles = [
    'src/app/(internal)/team/actions.ts',
    'src/app/(internal)/admin/employees/actions.ts',
    'src/app/change-password/actions.ts',
    'src/app/(internal)/account/actions.ts',
    'src/app/(dealer-app)/dealer/actions.ts',
    'src/app/(dealer-public)/dealer/actions.ts',
    'src/app/(internal)/pending/actions.ts',
  ];
  for (const rel of actionFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.ok(src.includes('formatAuthPasswordError('), `${rel} must use formatAuthPasswordError`);
  }

  // Sign-in doors MUST stay untouched (zero strength meter on sign-in screens)
  const signInFiles = [
    'src/app/login/login-form.tsx',
    'src/app/owner/login/owner-login-form.tsx',
    'src/app/(dealer-public)/dealer/login/login-form.tsx',
  ];
  for (const rel of signInFiles) {
    const src = fs.readFileSync(path.resolve(rel), 'utf8');
    assert.equal(src.includes('PasswordStrengthMeter'), false, `${rel} must NOT render PasswordStrengthMeter on sign-in`);
  }

  // CLI reset script MUST NOT default to pass@123 and MUST support --random
  const cliScript = fs.readFileSync(path.resolve('scripts/reset-staff-passwords.ts'), 'utf8');
  assert.equal(cliScript.includes('pass@123'), false, 'scripts/reset-staff-passwords.ts must not contain pass@123');
  assert.ok(cliScript.includes('--random'), 'scripts/reset-staff-passwords.ts must support --random');
  assert.ok(cliScript.includes('suggestTemporaryPassword'), 'scripts/reset-staff-passwords.ts must use suggestTemporaryPassword');
});

console.log(`\n${passed} checks passed.\n`);
