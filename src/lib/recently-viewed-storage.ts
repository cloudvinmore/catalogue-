// "Recently viewed" lives in this browser only (localStorage), client-safe. It holds ids, names and brands of products this person
// opened, never a price, a photo link or a customer. One list, owned by one signed-in user: anyone else reads it as empty, and the
// sign-in doors and the lock clear it.

import { BRANDS, type Brand } from '@/lib/types';

export const RECENTLY_VIEWED_KEY = 'indfurn_recently_viewed';
export const RECENTLY_VIEWED_EVENT = 'indfurn:recently-viewed';
export const MAX_RECENTLY_VIEWED = 6;

export type RecentScope = 'staff' | 'dealer';
export type RecentItem = { id: string; sku: string; name: string; brand: Brand; href: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const recentHref = (scope: RecentScope, id: string) => `${scope === 'dealer' ? '/dealer' : ''}/products/${id}`;

/**
 * The stored items of this user, newest first. Only the five known fields come back out, and `href` is rebuilt from the id, so
 * nothing else in storage can reach the screen or become a link.
 */
export function parseRecentlyViewed(raw: string | null, userId: string, scope: RecentScope): RecentItem[] {
  if (!raw) return [];
  try {
    const data: unknown = JSON.parse(raw);
    if (!data || typeof data !== 'object') return [];
    const { user, items } = data as { user?: unknown; items?: unknown };
    if (user !== userId || !Array.isArray(items)) return [];
    const out: RecentItem[] = [];
    for (const x of items as unknown[]) {
      if (!x || typeof x !== 'object') continue;
      const { id, sku, name, brand } = x as Record<string, unknown>;
      if (typeof id !== 'string' || !UUID.test(id) || typeof sku !== 'string' || typeof name !== 'string') continue;
      if (!(BRANDS as readonly unknown[]).includes(brand) || out.some((o) => o.id === id)) continue;
      out.push({ id, sku, name, brand: brand as Brand, href: recentHref(scope, id) });
      if (out.length === MAX_RECENTLY_VIEWED) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function readRecentlyViewedRaw(): string | null {
  try {
    return window.localStorage.getItem(RECENTLY_VIEWED_KEY);
  } catch {
    return null;
  }
}

export function recordRecentlyViewed(userId: string, scope: RecentScope, item: Omit<RecentItem, 'href'>) {
  // Built field by field: a caller's object may hold more than these.
  const next: RecentItem = { id: item.id, sku: item.sku, name: item.name, brand: item.brand, href: recentHref(scope, item.id) };
  const rest = parseRecentlyViewed(readRecentlyViewedRaw(), userId, scope).filter((x) => x.id !== item.id);
  try {
    window.localStorage.setItem(RECENTLY_VIEWED_KEY, JSON.stringify({ user: userId, items: [next, ...rest].slice(0, MAX_RECENTLY_VIEWED) }));
    window.dispatchEvent(new Event(RECENTLY_VIEWED_EVENT));
  } catch {
    /* storage full or blocked: there is simply no strip */
  }
}

export function clearRecentlyViewed() {
  try {
    window.localStorage.removeItem(RECENTLY_VIEWED_KEY);
    window.dispatchEvent(new Event(RECENTLY_VIEWED_EVENT));
  } catch {
    /* nothing to clear */
  }
}
