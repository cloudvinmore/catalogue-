/**
 * The local Supabase stand-in: one HTTP server on 127.0.0.1:54321 exposing
 *   /auth/v1/*  (GoTrue-compatible)   /rest/v1/*  (PostgREST-compatible)   /storage/v1/*  (Storage-compatible)
 * backed by PGlite (real Postgres: RLS, roles, triggers, plpgsql) and the local disk.
 */
import fs from 'node:fs';
import http from 'node:http';
import { API_URL, DATA_DIR, HOST, LOG_FILE, PORT } from './config';
import { createAuthHandler } from './auth';
import { closeDb, openDb, type Db } from './db';
import { HttpError, json, type Req, type Res } from './http';
import { createRestHandler } from './postgrest';
import { createStorageHandler } from './storage';

const MAX_BODY = 64 * 1024 * 1024;
const SERVICE_NAME = 'indfurn-local-supabase';

function readBody(req: http.IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, { message: 'Request body too large' }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export type LocalSupabase = { db: Db; close: () => Promise<void> };

export async function startLocalSupabase(opts: { log?: (m: string) => void } = {}): Promise<LocalSupabase> {
  const log = opts.log ?? ((m: string) => console.log(`[local-supabase] ${m}`));
  fs.mkdirSync(DATA_DIR, { recursive: true });
  try {
    if (fs.existsSync(LOG_FILE) && fs.statSync(LOG_FILE).size > 5 * 1024 * 1024) fs.truncateSync(LOG_FILE, 0);
  } catch {
    // best effort
  }
  const logFile = fs.createWriteStream(LOG_FILE, { flags: 'a' });

  const db = await openDb({ log });
  const rest = createRestHandler(db);
  const auth = createAuthHandler(db);
  const storage = createStorageHandler(db);

  const server = http.createServer(async (incoming, outgoing) => {
    const started = Date.now();
    const origin = incoming.headers.origin;
    const cors: Record<string, string> = {
      'access-control-allow-origin': origin ?? '*',
      'access-control-allow-headers': String(incoming.headers['access-control-request-headers'] ?? 'authorization, apikey, content-type, x-client-info, x-upsert, prefer, range, accept-profile, content-profile'),
      'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS',
      'access-control-expose-headers': 'content-range, content-length, etag, content-type, x-supabase-api-version',
      'access-control-max-age': '86400',
      vary: 'Origin',
    };
    let status = 500;
    let note = '';
    let res: Res;
    try {
      if (incoming.method === 'OPTIONS') {
        res = { status: 204 };
      } else {
        const url = new URL(incoming.url ?? '/', API_URL);
        const body = await readBody(incoming);
        const req: Req = { method: incoming.method ?? 'GET', url, headers: incoming.headers, body };
        const p = url.pathname;
        if (p === '/' || p === '/health') res = json(200, { ok: true, service: SERVICE_NAME, pid: process.pid, url: API_URL });
        else if (p.startsWith('/auth/v1')) res = await auth.handle(req, p.slice('/auth/v1'.length) || '/');
        else if (p.startsWith('/rest/v1')) res = await rest.handle(req, p.slice('/rest/v1'.length) || '/');
        else if (p.startsWith('/storage/v1')) res = await storage.handle(req, p.slice('/storage/v1'.length) || '/');
        else res = json(404, { message: 'Not found' });
      }
    } catch (e) {
      if (e instanceof HttpError) {
        res = json(e.status, e.payload, e.headers);
        note = e.message;
      } else {
        note = e instanceof Error ? (e.stack ?? e.message) : String(e);
        res = json(500, { message: 'Internal error in the local Supabase server', details: e instanceof Error ? e.message : String(e) });
        log(`500 ${incoming.method} ${incoming.url}: ${note}`);
      }
    }
    status = res.status;
    outgoing.writeHead(status, { ...(res.headers ?? {}), ...cors });
    outgoing.end(res.body);
    logFile.write(`${new Date().toISOString()} ${status} ${incoming.method} ${incoming.url} ${Date.now() - started}ms${note ? ` -- ${note}` : ''}\n`);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      reject(err.code === 'EADDRINUSE' ? new Error(`Port ${PORT} is already in use. Is another dev:local still running?`) : err);
    });
    server.listen(PORT, HOST, resolve);
  });

  return {
    db,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
      await closeDb(db);
      logFile.end();
    },
  };
}

/** True when our server (not something else) already answers on the port. */
export async function isOurServerRunning(): Promise<boolean> {
  try {
    const r = await fetch(`${API_URL}/health`, { signal: AbortSignal.timeout(1500) });
    const body = (await r.json()) as { service?: string };
    return body.service === SERVICE_NAME;
  } catch {
    return false;
  }
}
