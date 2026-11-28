/** `npm run local:reset` — wipe the local database + storage and rebuild it (migrations, seed, sample data). */
import fs from 'node:fs';
import { API_URL, DATA_DIR, DEV_USERS, PGDATA_DIR, STATE_FILE, STORAGE_DIR } from './config';
import { ensureRealProducts } from './ensure-data';
import { isOurServerRunning, startLocalSupabase } from './server';

async function main() {
  if (await isOurServerRunning()) {
    console.error(`The local Supabase is running at ${API_URL}. Stop it first (Ctrl+C in the "npm run dev:local" window), then run this again.`);
    process.exit(1);
  }
  console.log('Wiping .local-supabase (database + stored photos)...');
  for (const target of [PGDATA_DIR, STORAGE_DIR, STATE_FILE]) fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const sb = await startLocalSupabase({ log: (m) => console.log(m) });
  try {
    await ensureRealProducts(sb);
  } finally {
    await sb.close();
  }
  console.log('\nLocal data reset. Logins (employee ID / password):');
  for (const u of DEV_USERS) console.log(`  ${u.code}  ${u.password}  (${u.label})`);
  console.log('\nStart again with: npm run dev:local');
}

main().catch((e) => {
  console.error(`\nReset failed: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
