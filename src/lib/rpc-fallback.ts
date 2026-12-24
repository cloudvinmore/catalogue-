import 'server-only';

/** PostgREST and Postgres for "there is no such function": the migration that brings it has not been pasted yet. */
const MISSING = ['PGRST202', '42883'];

/**
 * A count or list function failed and the caller is about to use its slower read instead. A function that is simply not there yet
 * is expected and stays quiet; anything else is logged, because the screen looks right and nobody would notice.
 */
export function noteRpcFallback(name: string, error: { code?: string; message: string } | null): void {
  if (error && !MISSING.includes(error.code ?? '')) console.error(`[rpc] ${name} failed, using the slower read`, error.message);
}
