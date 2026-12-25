import 'server-only';
import type { PermissionSet } from '@/lib/auth/permissions';

/*
 * Middleware's short memory of WHO a session is (role and effective flags), so clicking around Admin, Team, Demand, Operations
 * and AI access does not read `my_profile` again for every page and every background request.
 *
 * It can only save a read, never decide against or instead of the live checks:
 * - the token is verified on every request before this is asked, and the key is that token (person, session, signature): another
 *   person, a new sign-in or a refreshed token has a key of its own, and a token that cannot be named is never kept;
 * - only an answer that opened a door is kept. A refusal, an inactive account or a failed read is asked again every time;
 * - an answer is used for 30 seconds from the moment it was asked for, then read again;
 * - the page, the action and Postgres still read the session, device lock and rights live, so someone switched off, signed out
 *   elsewhere or moved to another role is refused there at once.
 *
 * Kept in this server instance's memory only: never in a cookie, a header or a shared cache. Edge-safe.
 */
export const GATE_TTL_MS = 30_000;
const MAX_ENTRIES = 500;

export type GateFacts = { role: string; flags: PermissionSet };

const kept = new Map<string, { facts: GateFacts; askedAt: number }>(); // oldest first

/** The key for one VERIFIED token (`getClaims()`), or null when any part is missing: then nothing is kept or found. */
export function gateKey(verified: { claims?: { sub?: unknown; session_id?: unknown }; signature?: Uint8Array } | null | undefined): string | null {
  const sub = verified?.claims?.sub;
  const session = verified?.claims?.session_id;
  const signature = verified?.signature;
  if (typeof sub !== 'string' || !sub || typeof session !== 'string' || !session || !signature?.length) return null;
  return `${sub}|${session}|${Array.from(signature, (b) => b.toString(16).padStart(2, '0')).join('')}`;
}

/** What was read for this token in the last 30 seconds, else null. */
export function recallGate(key: string | null, now = Date.now()): GateFacts | null {
  const hit = key ? kept.get(key) : undefined;
  if (!key || !hit) return null;
  const age = now - hit.askedAt;
  if (age >= 0 && age < GATE_TTL_MS) return hit.facts;
  kept.delete(key); // too old, or the clock went backwards
  return null;
}

/** Keep an answer that opened a door. `askedAt` = when the read STARTED, so the 30 seconds never outlast the answer. */
export function rememberGate(key: string | null, facts: GateFacts, askedAt: number) {
  if (!key) return;
  kept.delete(key);
  kept.set(key, { facts, askedAt });
  for (const oldest of kept.keys()) {
    if (kept.size <= MAX_ENTRIES) break;
    kept.delete(oldest);
  }
}

/** A live read said no: whatever was kept for this token is wrong now. */
export function forgetGate(key: string | null) {
  if (key) kept.delete(key);
}
