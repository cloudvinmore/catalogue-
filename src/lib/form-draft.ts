/**
 * Unsaved-form drafts for shared tablets (idle lock or an ended session mid-form).
 *
 * - Stored in sessionStorage (this tab only, gone when the tab closes) under `indfurn_draft:<userId>:<route>`, 2 h TTL.
 * - Only plain text / selections the caller passes. Never passwords, passkeys, PINs, tokens or prices: `saveDraft` drops any
 *   key that looks like one (see BLOCKED_KEY), so a careless caller cannot store them.
 * - `purgeOtherUsers(userId)` runs when the app shell mounts: every draft of a different person is deleted before anything
 *   can read it, so the next person on the tablet never sees the last person's customers or notes.
 * - Pure functions over a Storage-like object so smoke can test them without a browser.
 */

export const DRAFT_PREFIX = 'indfurn_draft:';
export const DRAFT_TTL_MS = 2 * 60 * 60 * 1000;
/** Set by IdleLock / a 401 just before leaving, read by the sign-in doors for the reassurance line. */
export const DRAFT_FLAG = 'indfurn_draft_saved';
/** Fired on window before a lock / sign-out so mounted forms write their latest values. */
export const FLUSH_EVENT = 'indfurn:flush-drafts';

const BLOCKED_KEY = /pass(word|key|code)|^pin$|otp|token|secret|cvv|card_?num|price|^dp(_|$)|mrp/i;

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>;
type Stored = { v: 1; at: number; data: Record<string, unknown> };

export const draftKey = (userId: string, route: string) => `${DRAFT_PREFIX}${userId}:${route}`;

/** Only strings, numbers, booleans and string arrays survive; blocked names are dropped. */
export function cleanDraft(data: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    if (BLOCKED_KEY.test(k)) continue;
    if (typeof v === 'string') out[k] = v.slice(0, 4000);
    else if (typeof v === 'number' || typeof v === 'boolean') out[k] = v;
    else if (Array.isArray(v) && v.every((x) => typeof x === 'string')) out[k] = v.slice(0, 50);
  }
  return out;
}

function hasContent(data: Record<string, unknown>) {
  return Object.values(data).some((v) => (typeof v === 'string' ? v.trim() !== '' : Array.isArray(v) ? v.length > 0 : false));
}

export function saveDraft(store: StorageLike, userId: string, route: string, data: Record<string, unknown>, now = Date.now()) {
  if (!userId) return;
  const clean = cleanDraft(data);
  try {
    if (!hasContent(clean)) store.removeItem(draftKey(userId, route));
    else store.setItem(draftKey(userId, route), JSON.stringify({ v: 1, at: now, data: clean } satisfies Stored));
  } catch {
    /* storage full or blocked: drafts are a convenience */
  }
}

export function loadDraft(store: StorageLike, userId: string, route: string, now = Date.now()): Record<string, unknown> | null {
  if (!userId) return null;
  const key = draftKey(userId, route);
  try {
    const raw = store.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Stored;
    if (parsed?.v !== 1 || typeof parsed.at !== 'number' || now - parsed.at > DRAFT_TTL_MS || now < parsed.at - 60_000) {
      store.removeItem(key);
      return null;
    }
    return cleanDraft(parsed.data ?? {});
  } catch {
    store.removeItem(key);
    return null;
  }
}

export function clearDraft(store: StorageLike, userId: string, route: string) {
  try {
    store.removeItem(draftKey(userId, route));
  } catch {
    /* ignore */
  }
}

function draftKeys(store: StorageLike): string[] {
  const keys: string[] = [];
  for (let i = 0; i < store.length; i++) {
    const k = store.key(i);
    if (k?.startsWith(DRAFT_PREFIX)) keys.push(k);
  }
  return keys;
}

/** Deletes every draft that is not this person's, and this person's expired ones. Returns how many were removed. */
export function purgeOtherUsers(store: StorageLike, userId: string, now = Date.now()): number {
  let removed = 0;
  for (const k of draftKeys(store)) {
    const owner = k.slice(DRAFT_PREFIX.length).split(':')[0];
    let expired = false;
    if (owner === userId) {
      try {
        const at = (JSON.parse(store.getItem(k) ?? 'null') as Stored | null)?.at;
        expired = typeof at !== 'number' || now - at > DRAFT_TTL_MS;
      } catch {
        expired = true;
      }
    }
    if (owner !== userId || expired) {
      store.removeItem(k);
      removed++;
    }
  }
  return removed;
}

/** True when any (unexpired-or-not) draft is on this device; the doors use it only to word the lock note. */
export function anyDraft(store: StorageLike): boolean {
  return draftKeys(store).length > 0;
}
