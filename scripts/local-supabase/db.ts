/**
 * PGlite database: opens the persistent data dir, applies the platform stub + the app's own
 * migrations/seed (idempotent, re-applied only when the SQL files change) and, on a brand new
 * database, the dev seed (staff logins + sample products).
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import { catalogueSignature } from './real-products';
import { DATA_DIR, MIGRATIONS_DIR, PRODUCTS_DIR, PGDATA_DIR, SEED_FILE, SQL_DIR, STATE_FILE } from './config';
import { seedDev } from './seed-dev';

export type Db = PGlite;

export type State = { sqlHash?: string; devSeeded?: boolean; catalogue?: string };

export function readState(): State {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) as State;
  } catch {
    return {};
  }
}
export function writeState(state: State) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2));
}

function appSqlFiles(): string[] {
  const migrations = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.sql$/.test(f))
    .sort()
    .map((f) => path.join(MIGRATIONS_DIR, f));
  return [path.join(SQL_DIR, '00_platform.sql'), ...migrations, SEED_FILE];
}

export async function openDb(opts: { log?: (msg: string) => void } = {}): Promise<Db> {
  const log = opts.log ?? (() => {});
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const db = new PGlite(PGDATA_DIR, { extensions: { pg_trgm, pgcrypto } });
  await db.waitReady;

  const files = appSqlFiles();
  const hash = createHash('sha256');
  for (const f of files) hash.update(path.basename(f)).update(fs.readFileSync(f));
  const sqlHash = hash.digest('hex');

  const state = readState();
  if (state.sqlHash !== sqlHash) {
    log(state.sqlHash ? 'SQL files changed: re-applying migrations' : 'Applying migrations to a fresh database');
    for (const f of files) {
      try {
        await db.exec(fs.readFileSync(f, 'utf8'));
      } catch (e) {
        throw new Error(`${path.basename(f)} failed: ${e instanceof Error ? e.message : String(e)}`);
      }
      log(`  applied ${path.basename(f)}`);
    }
    state.sqlHash = sqlHash;
    writeState(state);
  }

  if (!state.devSeeded) {
    log('Seeding staff logins and sample products');
    await seedDev(db, log, { sampleProducts: catalogueSignature(PRODUCTS_DIR) === null });
    state.devSeeded = true;
    writeState(state);
  }
  return db;
}

/** Releases PGlite cleanly so the on-disk data dir never needs crash recovery. */
export async function closeDb(db: Db) {
  try {
    await db.close();
  } catch {
    // already closed
  }
}
