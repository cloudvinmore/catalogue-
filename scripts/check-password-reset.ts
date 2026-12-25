/**
 * Pure offline verification for Staff Password Reset (zero DB / Supabase Cloud access).
 *
 * Usage:
 *   npx tsx scripts/check-password-reset.ts
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  authResetMessage,
  generateTemporaryPassword,
  hasOuterWhitespace,
  parseResetPassword,
  resetPasswordChecks,
  sanitizeResetPassword,
} from '../src/lib/auth/password-reset';
import { password } from '../src/lib/validation/employee';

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

console.log('\nChecking Staff Password Reset invariants...\n');

test('Temporary password generator satisfies Zod password schema, avoids ambiguous O/0/I/l/1, and has no whitespace', () => {
  const seen = new Set<string>();
  const ambiguous = /[Oo0IilL1]/;

  for (let i = 0; i < 200; i += 1) {
    const pw = generateTemporaryPassword();
    assert.equal(pw, pw.trim(), `Generated password must not have leading/trailing spaces: "${pw}"`);
    assert.equal(/\s/.test(pw), false, `Generated password must not contain whitespace: "${pw}"`);
    assert.equal(ambiguous.test(pw), false, `Generated password must not contain ambiguous O/0/I/l/1: "${pw}"`);
    assert.ok(pw.length >= 8 && pw.length <= 72, `Generated password length out of range: ${pw.length}`);
    assert.ok(/[A-Z]/.test(pw) && /[a-z]/.test(pw), `Generated password must have upper and lower letters: "${pw}"`);
    assert.ok(/[0-9]/.test(pw), `Generated password must include a number: "${pw}"`);
    const parsed = password.safeParse(pw);
    assert.equal(parsed.success, true, `Zod password schema rejected generated password "${pw}"`);
    seen.add(pw);
  }

  assert.ok(seen.size > 150, `Expected varied generated passwords, got only ${seen.size} unique out of 200`);
});

test('Outer whitespace is sanitized before password validation without allowing padded short passwords', () => {
  assert.equal(sanitizeResetPassword('  Indf@4829  '), 'Indf@4829');
  assert.equal(sanitizeResetPassword('\tTeak@73952\n'), 'Teak@73952');
  assert.equal(sanitizeResetPassword(null), '');
  assert.equal(hasOuterWhitespace('Indf@4829 '), true);
  assert.equal(hasOuterWhitespace('Indf@4829'), false);

  const trimmedValid = parseResetPassword('  Indf@4829  ');
  assert.deepEqual(trimmedValid, { ok: true, password: 'Indf@4829' });

  // Space-padded 6-char password (raw length 10) MUST be rejected after trim
  const paddedShort = parseResetPassword('  abc123  ');
  assert.deepEqual(paddedShort, { ok: false, error: 'At least 8 characters' });

  // Spaces-only password (raw length 10) MUST be rejected
  const spacesOnly = parseResetPassword('          ');
  assert.deepEqual(spacesOnly, { ok: false, error: 'At least 8 characters' });

  // Missing number / letter / too long
  assert.deepEqual(parseResetPassword('abcdefgh'), { ok: false, error: 'Include a number' });
  assert.deepEqual(parseResetPassword('12345678'), { ok: false, error: 'Include a letter' });
  assert.deepEqual(parseResetPassword(`${'a'.repeat(72)}1`), { ok: false, error: 'At most 72 characters' });

  // Live requirement checks mirror trimmed validation
  const partialChecks = resetPasswordChecks('  abc123 ');
  assert.equal(partialChecks.minLength, false);
  assert.equal(partialChecks.hasLetter, true);
  assert.equal(partialChecks.hasNumber, true);
  assert.equal(partialChecks.outerSpace, true);
  assert.equal(partialChecks.allMet, false);

  const validChecks = resetPasswordChecks('Teak@73952');
  assert.equal(validChecks.allMet, true);
  assert.equal(validChecks.outerSpace, false);
});

test('authResetMessage maps Supabase Auth errors cleanly and never leaks raw engine text', () => {
  const originalError = console.error;
  const logged: unknown[][] = [];
  console.error = (...args: unknown[]) => logged.push(args);

  try {
    const WEAK = 'Choose a stronger password (at least 8 characters with letters and numbers).';
    const SAME = 'Enter a different password from their current one.';
    const NOT_FOUND = 'This staff login was not found in authentication. Ask the owner to check the account.';
    const GENERIC = 'Could not update the password right now. Please try again.';

    // weak_password variants
    assert.equal(authResetMessage({ code: 'weak_password', message: 'Password is weak' }), WEAK);
    assert.equal(authResetMessage({ name: 'AuthWeakPasswordError', message: 'Password found in breach' }), WEAK);
    assert.equal(authResetMessage({ message: 'Password should be at least 8 characters.' }), WEAK);
    assert.equal(authResetMessage({ message: 'Password is too weak or easy to guess' }), WEAK);

    // same_password variants
    assert.equal(authResetMessage({ code: 'same_password', message: 'New password should be different from the old password.' }), SAME);
    assert.equal(authResetMessage({ message: 'New password should be different from the old password.' }), SAME);

    // user_not_found variants
    assert.equal(authResetMessage({ code: 'user_not_found', message: 'User not found' }), NOT_FOUND);
    assert.equal(authResetMessage({ status: 404, message: 'Not found' }), NOT_FOUND);
    assert.equal(authResetMessage({ message: 'User not found in auth.users' }), NOT_FOUND);

    // Unknown / raw engine errors MUST NOT leak internal details
    const rawMsg = 'PostgREST/GoTrue internal panic: dial tcp 10.0.0.1:5432 refused';
    const unknownOut = authResetMessage({ code: 'unexpected_failure', status: 500, message: rawMsg });
    assert.equal(unknownOut, GENERIC);
    assert.equal(unknownOut.includes('GoTrue'), false);
    assert.equal(unknownOut.includes('5432'), false);

    assert.equal(authResetMessage(null), GENERIC);
    assert.equal(authResetMessage(undefined), GENERIC);

    // Confirm server-side logging happened for each error
    assert.equal(logged.length, 12);
    assert.equal(logged[0]?.[0], '[staff] reset password');
  } finally {
    console.error = originalError;
  }
});

test('Server actions preserve security guards, must_change_password, lockout clearing, and Auth error mapping', () => {
  const teamActions = fs.readFileSync(path.resolve('src/app/(internal)/team/actions.ts'), 'utf8');
  const adminActions = fs.readFileSync(path.resolve('src/app/(internal)/admin/employees/actions.ts'), 'utf8');

  // Team action invariants
  const teamResetBlock = teamActions.slice(teamActions.indexOf('export async function resetMemberPassword'));
  const teamResetEnd = teamResetBlock.indexOf('export async function ', 10);
  const teamResetFn = teamResetBlock.slice(0, teamResetEnd > 0 ? teamResetEnd : undefined);

  assert.ok(teamResetFn.includes('await gate(leaderId)'), 'resetMemberPassword must keep gate(leaderId)');
  assert.ok(teamResetFn.includes('parseResetPassword(newPassword)'), 'resetMemberPassword must sanitize & validate password');
  assert.ok(teamResetFn.includes('await loadMember(id, g.leaderId)'), 'resetMemberPassword must keep loadMember check');
  assert.ok(teamResetFn.includes('authResetMessage(error)'), 'resetMemberPassword must map Auth errors with authResetMessage');
  assert.equal(teamResetFn.includes('dbMessage(error)'), false, 'resetMemberPassword must NOT pass Auth errors to dbMessage');
  assert.ok(teamResetFn.includes('must_change_password: true'), 'resetMemberPassword must keep must_change_password: true');
  assert.ok(teamResetFn.includes('clearFailures(signInKey(person.employee_code))'), 'resetMemberPassword must clear login failures');
  assert.ok(teamActions.includes('data.manager_id !== leaderId || !isTeamRole(data.role)'), 'loadMember must keep manager_id and isTeamRole guard');

  // Admin action invariants
  const adminResetFn = adminActions.slice(adminActions.indexOf('export async function resetEmployeePassword'));
  assert.ok(adminResetFn.includes("authorize(['super_admin'])"), 'resetEmployeePassword must stay super_admin only');
  assert.ok(adminResetFn.includes('parseResetPassword(newPassword)'), 'resetEmployeePassword must sanitize & validate password');
  assert.ok(adminResetFn.includes('authResetMessage(error)'), 'resetEmployeePassword must map Auth errors with authResetMessage');
  assert.equal(adminResetFn.includes('dbMessage(error)'), false, 'resetEmployeePassword must NOT pass Auth errors to dbMessage');
  assert.ok(adminResetFn.includes('must_change_password: id !== auth.profile.id'), 'resetEmployeePassword must set must_change_password for other accounts');
  assert.ok(adminResetFn.includes('clearFailures(signInKey(person.employee_code))'), 'resetEmployeePassword must clear login failures');
});

console.log(`\n${passed} checks passed.\n`);
