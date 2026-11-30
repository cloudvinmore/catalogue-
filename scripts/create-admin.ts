/**
 * Bootstrap the first super_admin (or any staff member) from the terminal.
 *   npm run create-admin
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local.
 * The password is typed interactively (hidden) so it never lands in shell history.
 */
import { config } from 'dotenv';
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';
import { createClient } from '@supabase/supabase-js';

config({ path: '.env.local' });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}

let muted = false;
const output = new Writable({
  write(chunk, _enc, cb) {
    if (!muted) process.stdout.write(chunk);
    cb();
  },
});
const rl = createInterface({ input: process.stdin, output, terminal: true });
const ask = (q: string) => new Promise<string>((resolve) => rl.question(q, (a) => resolve(a.trim())));
const askHidden = async (q: string) => {
  process.stdout.write(q);
  muted = true;
  const a = await ask('');
  muted = false;
  process.stdout.write('\n');
  return a;
};

async function main() {
  const code = (await ask('Employee ID (e.g. EMP-001): ')).toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(code)) throw new Error('Employee ID must be letters, numbers and dashes (2-20 chars).');
  const fullName = await ask('Full name: ');
  if (fullName.length < 2) throw new Error('Full name is required.');
  const designation = (await ask('Designation [Managing Director]: ')) || 'Managing Director';
  const password = await askHidden('Password (8+ chars, letter + number): ');
  if (password.length < 8 || !/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) throw new Error('Password too weak.');
  const confirm = await askHidden('Repeat password: ');
  if (confirm !== password) throw new Error('Passwords do not match.');

  const admin = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } });
  const email = `${code.toLowerCase()}@staff.indfurn.local`;

  const { data: existing } = await admin.from('profiles').select('id').eq('employee_code', code).maybeSingle();
  if (existing) throw new Error(`${code} already exists. Reset the password from /admin/employees instead.`);

  const { data, error } = await admin.auth.admin.createUser({ email, password, email_confirm: true, user_metadata: { employee_code: code } });
  if (error || !data.user) throw new Error(error?.message ?? 'createUser failed');

  const { error: pErr } = await admin.from('profiles').insert({
    id: data.user.id,
    employee_code: code,
    full_name: fullName,
    designation,
    department: 'Management',
    role: 'super_admin',
    approval_status: 'APPROVED',
    is_active: true,
  });
  if (pErr) {
    await admin.auth.admin.deleteUser(data.user.id);
    throw new Error(`Profile insert failed (did you run the migrations?): ${pErr.message}`);
  }
  console.log(`\nCreated super_admin ${code} (${fullName}). Sign in at /owner/login with ${code} and the password.`);
}

main()
  .catch((e) => {
    console.error(`\nError: ${e instanceof Error ? e.message : e}`);
    process.exitCode = 1;
  })
  .finally(() => rl.close());
