import type { Db } from './db';
import type { Principal } from './http';

export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

export function quoteIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/**
 * Runs `fn` in ONE transaction as the caller's Postgres role with Supabase-style JWT settings,
 * so RLS, `auth.uid()` and role grants behave exactly as on the hosted platform.
 * Throwing inside `fn` rolls everything back.
 */
export async function asPrincipal<T>(db: Db, who: Principal, opts: { readOnly?: boolean }, fn: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    if (opts.readOnly) await tx.exec('set transaction read only');
    await tx.exec(`set local role ${quoteIdent(who.role)}`);
    await tx.query(
      `select set_config('request.jwt.claims', $1, true),
              set_config('request.jwt.claim.sub', $2, true),
              set_config('request.jwt.claim.role', $3, true),
              set_config('request.jwt.claim.email', $4, true)`,
      [JSON.stringify(who.claims), who.sub ?? '', who.role, typeof who.claims.email === 'string' ? who.claims.email : ''],
    );
    return fn(tx);
  });
}
