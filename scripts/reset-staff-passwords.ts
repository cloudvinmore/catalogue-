/**
 * Bulk temporary-password reset for internal staff on the Supabase Cloud project.
 *   npx tsx scripts/reset-staff-passwords.ts --random [--exclude IN1015,IN1008] [--only IN1001,IN1002]          dry run (default): writes nothing
 *   npx tsx scripts/reset-staff-passwords.ts --password <value> [--exclude ...] [--only ...] --yes               executes with one strong temporary password
 *   npx tsx scripts/reset-staff-passwords.ts --random [--exclude ...] [--only ...] --yes                         executes with a unique strong password per person
 *
 * For each selected person: Auth password = the temporary one, profiles.must_change_password = true (first sign-in goes to
 * /change-password), and the sign-in lockout rows for signin:<CODE> are cleared. Staff ID, profile details, permissions,
 * device bindings and the ID card token are not touched.
 * super_admin (owner) and dealer_owner / dealer_staff accounts are ALWAYS skipped, even when named in --only.
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local; never prints service keys.
 */
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';
import { sanitizeResetPassword } from '../src/lib/auth/password-reset';
import { evaluatePasswordStrength, formatAuthPasswordError, suggestTemporaryPassword } from '../src/lib/auth/password-strength';
import { password as staffPasswordSchema } from '../src/lib/validation/employee';

config({ path: '.env.local', quiet: true });

const PROTECTED_ROLES = ['super_admin', 'dealer_owner', 'dealer_staff'];
const CODE_RE = /^[A-Z]{2}\d{4}$|^EMP-\d{3}$/;
const USAGE =
  'Usage: npx tsx scripts/reset-staff-passwords.ts (--password <value> | --random) [--dry-run | --yes] [--exclude <codes>] [--only <codes>]';
// Same as src/lib/auth/attempts.ts (that file is server-only and cannot be imported here).
const signInKey = (code: string) => `signin:${code.trim().toUpperCase()}`.slice(0, 120);

type Profile = { id: string; role: string; employee_code: string | null; full_name: string; is_active: boolean };

function parseCodes(flag: string, value: string | undefined): string[] {
  if (!value || value.startsWith('--')) throw new Error(`${flag} needs a value.`);
  const codes = value.split(',').map((c) => c.trim().toUpperCase()).filter(Boolean);
  if (!codes.length) throw new Error(`${flag} needs at least one employee code.`);
  const bad = codes.filter((c) => !CODE_RE.test(c));
  if (bad.length) throw new Error(`${flag}: not an employee code: ${bad.join(', ')}`);
  return codes;
}

function parseArgs(argv: readonly string[]) {
  let execute = false;
  let dryRun = false;
  let random = false;
  let password: string | null = null;
  let exclude: string[] = [];
  let only: string[] | null = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--yes') execute = true;
    else if (a === '--dry-run') dryRun = true;
    else if (a === '--random') random = true;
    else if (a === '--password') {
      const v = argv[++i];
      if (!v || v.startsWith('--')) throw new Error('--password needs a value.');
      password = v;
    } else if (a === '--exclude') exclude = parseCodes(a, argv[++i]);
    else if (a === '--only') only = parseCodes(a, argv[++i]);
    else throw new Error(`Unknown option "${a}". ${USAGE}`);
  }
  if (execute && dryRun) throw new Error('Use --dry-run or --yes, not both.');
  if (random && password !== null) throw new Error('Use --password <value> or --random, not both.');
  if (!random && password === null) {
    throw new Error(`Provide --password <value> or --random (weak defaults are no longer allowed). ${USAGE}`);
  }

  let validatedPassword: string | null = null;
  if (password !== null) {
    const cleaned = sanitizeResetPassword(password);
    const ok = staffPasswordSchema.safeParse(cleaned);
    if (!ok.success) throw new Error(`--password: ${ok.error.issues[0]?.message ?? 'not accepted'}`);
    const strength = evaluatePasswordStrength(ok.data, 8);
    if (strength.isCommon) {
      throw new Error('--password: This password is too common and will be rejected by Supabase Auth. Choose a stronger password or use --random.');
    }
    validatedPassword = ok.data;
  }

  return { execute, random, password: validatedPassword, exclude, only };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  const host = new URL(url).host;
  if (!host.endsWith('.supabase.co')) throw new Error(`.env.local points at ${host}, which is not a Supabase Cloud project. Nothing was touched.`);
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  console.log(`Project:  ${host}`);
  console.log(`Mode:     ${opts.execute ? 'RESET PASSWORDS (--yes)' : 'dry run. Nothing will be written.'}`);
  console.log(`Password: ${opts.random ? 'unique random temporary password per account (--random)' : 'supplied via --password (not printed)'}`);

  const profiles: Profile[] = [];
  for (;;) {
    const { data, error } = await db.from('profiles').select('id, role, employee_code, full_name, is_active').range(profiles.length, profiles.length + 999);
    if (error) throw new Error(`Reading profiles: ${error.message}`);
    if (!data.length) break;
    profiles.push(...(data as Profile[]));
  }

  const known = new Set(profiles.map((p) => (p.employee_code ?? '').toUpperCase()));
  const unknownCodes = [...opts.exclude, ...(opts.only ?? [])].filter((c) => !known.has(c));
  if (unknownCodes.length) console.log(`Note: no profile for ${[...new Set(unknownCodes)].join(', ')} (ignored).`);

  const exclude = new Set(opts.exclude);
  const only = opts.only ? new Set(opts.only) : null;
  const selected: Profile[] = [];
  const skipped: { p: Profile; why: string }[] = [];
  for (const p of profiles) {
    const code = (p.employee_code ?? '').toUpperCase();
    if (PROTECTED_ROLES.includes(p.role)) skipped.push({ p, why: `protected role (${p.role})` });
    else if (!code) skipped.push({ p, why: 'no employee code' });
    else if (exclude.has(code)) skipped.push({ p, why: 'excluded (--exclude)' });
    else if (only && !only.has(code)) skipped.push({ p, why: 'not in --only' });
    else selected.push(p);
  }
  const byCode = (a: Profile, b: Profile) => (a.employee_code ?? '').localeCompare(b.employee_code ?? '');
  selected.sort(byCode);
  skipped.sort((a, b) => byCode(a.p, b.p));

  const line = (p: Profile) => `  ${(p.employee_code ?? '-').padEnd(8)} ${p.full_name.padEnd(32)} ${p.role}${p.is_active ? '' : ' (inactive)'}`;
  console.log(`\nWILL RESET (${selected.length}): temporary password set, must_change_password = true, lockout cleared`);
  for (const p of selected) console.log(line(p));
  const dealers = skipped.filter((s) => s.p.role.startsWith('dealer_')).length;
  console.log(`\nWILL SKIP (${skipped.length - dealers} staff/owner, plus ${dealers} dealer account(s) not listed)`);
  for (const s of skipped) if (!s.p.role.startsWith('dealer_')) console.log(`${line(s.p)}  <- ${s.why}`);

  if (!opts.execute) {
    console.log('\nDry run finished. Nothing was written. To reset these accounts, add --yes to the same command.');
    return;
  }

  let done = 0;
  const failed: string[] = [];
  for (const p of selected) {
    const code = (p.employee_code ?? '').toUpperCase();
    const nextPassword = opts.random ? suggestTemporaryPassword() : opts.password!;
    try {
      const auth = await db.auth.admin.updateUserById(p.id, { password: nextPassword });
      if (auth.error) {
        const friendly = formatAuthPasswordError(auth.error, 'reset', 'cli-reset');
        const isWeak =
          auth.error.code === 'weak_password' ||
          /weak|easy\s+to\s+guess|leaked|pwned/i.test(auth.error.message ?? '');
        const hint = isWeak ? ' Hint: choose a stronger --password or rerun with --random.' : '';
        throw new Error(`${friendly}${hint}`);
      }
      // Re-checking the role in the filter keeps an owner or dealer safe even if a role changed since the read.
      const flag = await db.from('profiles').update({ must_change_password: true }).eq('id', p.id).not('role', 'in', `(${PROTECTED_ROLES.join(',')})`).select('id');
      if (flag.error) throw new Error(`password set but account not marked: ${flag.error.message}`);
      const cleared = await db.rpc('auth_fail_clear', { p_key: signInKey(code) });
      if (cleared.error) console.log(`  warning: ${code} lockout not cleared (${cleared.error.message})`);
      done++;
      console.log(opts.random ? `  ${String(done).padStart(2)}/${selected.length}  ${code.padEnd(8)}  ${nextPassword}` : `  ${String(done).padStart(2)}/${selected.length}  ${code}`);
    } catch (e) {
      failed.push(code);
      console.log(`  FAILED ${code}: ${e instanceof Error ? e.message : e}`);
    }
  }
  console.log(`\nDone. Updated: ${done}. Skipped: ${skipped.length}. Failed: ${failed.length}${failed.length ? ` (${failed.join(', ')}); run again to retry` : ''}.`);
  console.log('Each person signs in on /login with their Staff ID and the temporary password, then chooses their own.');
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
