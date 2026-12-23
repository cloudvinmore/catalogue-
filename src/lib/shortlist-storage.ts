// The shortlist lives in this tab only (sessionStorage) and holds no price. Client-safe: the sign-in doors and the lock use
// it to forget the picks of whoever held the tablet before.

import type { ShortlistItem } from '@/lib/catalogue-shared';

export const SHORTLIST_KEY = 'indfurn_shortlist';
/** The key before the shortlist had its own name; read once so an open tab keeps its picks. */
const LEGACY_KEY = 'indfurn_compare_tray';
export const SHORTLIST_CLEARED_EVENT = 'indfurn:shortlist-cleared';
/** The customer visit the picks belong to (QA P1-8): another visit on this tab starts with an empty shortlist. */
export const SHORTLIST_OWNER_KEY = 'indfurn_shortlist_owner';
export const MAX_SHORTLIST = 12;
export const MAX_COMPARE = 3;
const MAX_QTY = 999;

/** Only the known fields come back out of storage, so nothing else can ride along. */
export function toShortlistItem(x: ShortlistItem): ShortlistItem {
  const item: ShortlistItem = { id: x.id, sku_code: x.sku_code, name: x.name, brand: x.brand, heroUrl: typeof x.heroUrl === 'string' ? x.heroUrl : null };
  if (typeof x.variantId === 'string') item.variantId = x.variantId;
  if (Number.isInteger(x.qty) && x.qty! >= 1 && x.qty! <= MAX_QTY) item.qty = x.qty;
  return item;
}

export function readShortlist(): ShortlistItem[] {
  try {
    const legacy = window.sessionStorage.getItem(LEGACY_KEY);
    if (legacy !== null) {
      if (window.sessionStorage.getItem(SHORTLIST_KEY) === null) window.sessionStorage.setItem(SHORTLIST_KEY, legacy);
      window.sessionStorage.removeItem(LEGACY_KEY);
    }
    const parsed: unknown = JSON.parse(window.sessionStorage.getItem(SHORTLIST_KEY) ?? '[]');
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((x): x is ShortlistItem => Boolean(x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.sku_code === 'string'))
      .slice(0, MAX_SHORTLIST)
      .map(toShortlistItem);
  } catch {
    return [];
  }
}

export function writeShortlist(items: ShortlistItem[]) {
  try {
    if (items.length === 0) window.sessionStorage.removeItem(SHORTLIST_KEY);
    else window.sessionStorage.setItem(SHORTLIST_KEY, JSON.stringify(items));
  } catch {
    /* storage full or blocked: the picks stay in memory */
  }
}

export function clearShortlist() {
  try {
    window.sessionStorage.removeItem(SHORTLIST_KEY);
    window.sessionStorage.removeItem(LEGACY_KEY);
    window.sessionStorage.removeItem(SHORTLIST_OWNER_KEY);
  } catch {
    /* nothing to clear */
  }
  window.dispatchEvent(new Event(SHORTLIST_CLEARED_EVENT));
}

/**
 * Ties the shortlist to the open visit. Picks made with no visit open are adopted by the next visit (shortlist first, then
 * "Make quotation" with a quick-added customer); picks made during visit A are dropped the moment visit B is on this tab
 * (a switch, a handover, a phone order, a new customer), so one customer's shortlist never shows up in another's.
 * Returns true when it cleared the list. Pure apart from sessionStorage.
 */
export function scopeShortlistToVisit(visitId: string | null): boolean {
  if (!visitId) return false;
  try {
    const owner = window.sessionStorage.getItem(SHORTLIST_OWNER_KEY);
    if (owner === visitId) return false;
    if (owner === null) {
      window.sessionStorage.setItem(SHORTLIST_OWNER_KEY, visitId);
      return false;
    }
    clearShortlist();
    window.sessionStorage.setItem(SHORTLIST_OWNER_KEY, visitId);
    return true;
  } catch {
    return false;
  }
}
