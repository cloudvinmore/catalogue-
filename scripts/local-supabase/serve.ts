/** `npm run local:supabase` — run only the local Supabase stand-in (use `npm run dev` for Next.js yourself). */
import { API_URL } from './config';
import { startLocalSupabase } from './server';

async function main() {
  const sb = await startLocalSupabase();
  console.log(`\nLocal Supabase is running at ${API_URL}  (Ctrl+C to stop)\n`);
  let stopping = false;
  const stop = async () => {
    if (stopping) return;
    stopping = true;
    await sb.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

main().catch((e) => {
  console.error(`\nCould not start the local Supabase: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
