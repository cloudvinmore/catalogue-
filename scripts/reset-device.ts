/**
 * Break-glass for the single-device lock (migration 029), for when the owner is locked out.
 *   npm run reset-device -- --code EMP-001          unbind that person's device (their next sign-in binds a new one)
 *   npm run reset-device -- --code EMP-001 --off    ... and set the lock mode to Off for everyone
 * Reads NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY from .env.local.
 *
 * Without this machine, in the Supabase SQL Editor (switches the lock off for everyone):
 *   update public.app_settings set value = '{"mode":"off"}' where key = 'device_lock';
 */
import { config } from 'dotenv';
import { createClient } from '@supabase/supabase-js';

config({ path: '.env.local' });

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}

function must<T>(res: { data: T; error: { message: string } | null }, what: string): T {
  if (res.error) throw new Error(`${what}: ${res.error.message}`);
  return res.data;
}

async function main() {
  const args = process.argv.slice(2);
  const code = args[args.indexOf('--code') + 1]?.trim().toUpperCase();
  if (!args.includes('--code') || !code || !/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(code)) {
    throw new Error('Usage: npm run reset-device -- --code EMP-001 [--off]');
  }
  const admin = createClient(url!, key!, { auth: { persistSession: false, autoRefreshToken: false } });

  const person = must(await admin.from('profiles').select('id, full_name').eq('employee_code', code).maybeSingle(), 'Looking up the account');
  if (!person) throw new Error(`No account with employee ID ${code}.`);

  must(await admin.from('auth_device_sessions').delete().eq('profile_id', person.id), 'Ending sessions (is migration 029 applied?)');
  const revoked = must(
    await admin.from('staff_devices').update({ revoked_at: new Date().toISOString() }).eq('profile_id', person.id).eq('kind', 'personal').is('revoked_at', null).select('id'),
    'Unbinding the device',
  );
  // A person locked out may also have run into the sign-in limiter.
  must(await admin.rpc('auth_fail_clear', { p_key: `signin:${code}` }), 'Clearing sign-in attempts');
  console.log(`${person.full_name} (${code}): ${revoked?.length ? 'device unbound' : 'no device was bound'}; sessions ended. Their next sign-in registers the device they use.`);

  if (args.includes('--off')) {
    must(await admin.from('app_settings').upsert({ key: 'device_lock', value: { mode: 'off' } }), 'Switching the lock off');
    console.log('Device lock mode set to Off. Switch it back on from /admin/devices.');
  }
}

main().catch((e) => {
  console.error(`\nError: ${e instanceof Error ? e.message : e}`);
  process.exitCode = 1;
});
