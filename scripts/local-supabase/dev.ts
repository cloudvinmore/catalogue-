/**
 * `npm run dev:local` — one command, no Docker, no cloud project:
 *   1. writes/refreshes .env.local with local Supabase values (backing up any real one first)
 *   2. starts the local Supabase stand-in (PGlite + Auth/REST/Storage shim), applying migrations + seed
 *   3. starts `next dev`, then prints the login cheat sheet once Next.js is ready
 * Nothing under src/ knows about any of this: it only reads NEXT_PUBLIC_SUPABASE_URL & friends.
 */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { ANON_KEY, API_URL, ENV_MARKER, ROOT, SERVICE_ROLE_KEY, TEST_ID_CARD_PNG, devCredentialsBlock, envFileBody } from './config';
import { ensureRealProducts } from './ensure-data';
import { isOurServerRunning, startLocalSupabase, type LocalSupabase } from './server';

const ENV_FILE = path.join(ROOT, '.env.local');

function portFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(false));
    s.once('listening', () => s.close(() => resolve(true)));
    s.listen(port);
  });
}

async function pickAppPort(): Promise<number> {
  const wanted = Number(process.env.PORT ?? 3000);
  for (let p = wanted; p < wanted + 10; p++) if (await portFree(p)) return p;
  throw new Error(`No free port between ${wanted} and ${wanted + 9} for Next.js.`);
}

/** The laptop's private IPv4 addresses (Wi-Fi first), for the "open it on a phone" line. */
function lanAddresses(): string[] {
  const out: { name: string; ip: string }[] = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal && !a.address.startsWith('169.254.')) out.push({ name, ip: a.address });
  }
  out.sort((a, b) => Number(/wi-?fi|wlan|wireless/i.test(b.name)) - Number(/wi-?fi|wlan|wireless/i.test(a.name)));
  return out.map((x) => x.ip);
}

/** A public address someone put in .env.local (a tunnel or LAN address). The localhost default does not count. */
function savedAppUrl(): string | undefined {
  if (!fs.existsSync(ENV_FILE)) return undefined;
  return [...fs.readFileSync(ENV_FILE, 'utf8').matchAll(/^[ \t]*NEXT_PUBLIC_APP_URL[ \t]*=[ \t]*["']?([^"'\s#]+)/gm)]
    .map((m) => m[1].replace(/\/+$/, ''))
    .filter((u) => !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(u))
    .pop(); // the last one wins, as when a line is added below the old one
}

function writeEnvFile(appUrl: string) {
  const existing = fs.existsSync(ENV_FILE) ? fs.readFileSync(ENV_FILE, 'utf8') : '';
  // Kept between runs, so visits survive a restart; generated the first time.
  const secret = /^VISIT_COOKIE_SECRET=(.{32,})$/m.exec(existing)?.[1].trim() ?? randomBytes(32).toString('base64url');
  const body = `${envFileBody(appUrl)}VISIT_COOKIE_SECRET=${secret}\n`;
  if (existing) {
    const current = existing;
    if (current === body) return;
    if (!current.includes(ENV_MARKER)) {
      let backup = path.join(ROOT, '.env.local.backup');
      if (fs.existsSync(backup)) backup = path.join(ROOT, `.env.local.backup-${Date.now()}`);
      fs.copyFileSync(ENV_FILE, backup);
      console.log(`Your existing .env.local was kept as ${path.basename(backup)} (git-ignored). Copy it back over .env.local to use that Supabase again.`);
    }
  }
  fs.writeFileSync(ENV_FILE, body);
}

function cheatSheet(appUrl: string, port: number) {
  const lan = lanAddresses().map((ip) => ` Phone (same Wi-Fi) http://${ip}:${port}/login`).join('\n');
  const line = '-'.repeat(66);
  console.log(`
${line}
 INDFURN local dev is ready
${line}
 App                ${appUrl}
 QR Base URL: ${appUrl}
${lan || ' Phone (same Wi-Fi) no network address found: connect this laptop to Wi-Fi'}
 Phone (tunnel)     cloudflared tunnel --url http://localhost:${port}   (open the printed https URL)
 Local Supabase     ${API_URL}   (Auth + REST + Storage; data in .local-supabase/)

 Sign in (local dev only; the owner ID is refused on /login)
${devCredentialsBlock(appUrl)}

 ID card QR test    ${path.relative(ROOT, TEST_ID_CARD_PNG)}
                    (scan it on /login: phone camera, or "Scan from photo")
 Reset local data   Ctrl+C here, then:  npm run local:reset
 Use real Supabase  replace .env.local with your cloud/VPS values (see .env.example),
                    then run:  npm run dev      (src/ needs no changes)
 Request log        .local-supabase/server.log
${line}
`);
}

function killTree(child: ChildProcess | null) {
  if (!child || child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGTERM');
}

async function main() {
  const nextBin = path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next');
  if (!fs.existsSync(nextBin)) throw new Error('Dependencies are missing. Run "npm install" first.');

  // A leftover production build (`next build` in this folder) makes `next dev` serve broken chunks (404 / text/plain). Dev never writes BUILD_ID.
  const nextDir = path.join(ROOT, '.next');
  if (fs.existsSync(path.join(nextDir, 'BUILD_ID'))) {
    console.log('Removing a stale production build from .next so the dev server starts clean...');
    fs.rmSync(nextDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }

  const appPort = await pickAppPort();
  // A custom NEXT_PUBLIC_APP_URL (shell or .env.local) is kept across restarts: it is what QR codes are printed with.
  const appUrl = process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, '') || savedAppUrl() || `http://localhost:${appPort}`;
  writeEnvFile(appUrl);

  let sb: LocalSupabase | null = null;
  if (await isOurServerRunning()) {
    console.log(`Local Supabase is already running at ${API_URL}; reusing it.`);
  } else {
    console.log('Starting the local Supabase (the first run builds the database, this can take ~30 seconds)...');
    sb = await startLocalSupabase();
    console.log(`Local Supabase ready at ${API_URL}`);
    await ensureRealProducts(sb);
  }

  const env = {
    ...process.env,
    NEXT_PUBLIC_SUPABASE_URL: API_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: ANON_KEY,
    SUPABASE_SERVICE_ROLE_KEY: SERVICE_ROLE_KEY,
    NEXT_PUBLIC_APP_URL: appUrl,
    FORCE_COLOR: '1',
  };
  const next = spawn(process.execPath, [nextBin, 'dev', '-H', '0.0.0.0', '-p', String(appPort)], { cwd: ROOT, env, stdio: ['inherit', 'pipe', 'pipe'] });

  let sheetShown = false;
  const forward = (stream: NodeJS.WriteStream) => (chunk: Buffer) => {
    stream.write(chunk);
    if (!sheetShown && /Ready in/.test(chunk.toString('utf8'))) {
      sheetShown = true;
      cheatSheet(appUrl, appPort);
    }
  };
  next.stdout?.on('data', forward(process.stdout));
  next.stderr?.on('data', forward(process.stderr));

  let stopping = false;
  const shutdown = async (code: number) => {
    if (stopping) return;
    stopping = true;
    console.log('\nStopping...');
    killTree(next);
    await sb?.close();
    process.exit(code);
  };
  process.on('SIGINT', () => void shutdown(0));
  process.on('SIGTERM', () => void shutdown(0));
  process.on('SIGHUP', () => void shutdown(0));
  next.on('exit', (code) => void shutdown(code ?? 0));
}

main().catch((e) => {
  console.error(`\nCould not start: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
