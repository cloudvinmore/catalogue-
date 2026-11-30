import 'server-only';
import { canAccess, type PermissionSet } from '@/lib/auth/permissions';

const PRICE_KEY = /(^|_)(dp|mrp|price|prices|delta|gst|markup|rate)(_|$)|price/i;
const DP_KEY = /(^|_)dp(_|$)|dealer_?price/i;

/** What a payload may carry: no prices, MRP only, or MRP + dealer price. */
export type PriceAccess = 'none' | 'mrp' | 'dp';

/**
 * The most a person may ever receive, from their EFFECTIVE permissions (role and department ceilings already applied:
 * warehouse / production never hold view_mrp, view_dp never comes without view_mrp).
 */
export function priceAccessFor(profile: { permissions: PermissionSet } | null | undefined): PriceAccess {
  if (!profile || !canAccess(profile, 'view_mrp')) return 'none';
  return canAccess(profile, 'view_dp') ? 'dp' : 'mrp';
}

/**
 * Defence in depth for the warehouse rule: walks a payload that is about to be sent to a
 * price-free viewer and throws if any object key looks like a price field. Free-text spec
 * names (inside `specs`) are skipped because admins name those themselves.
 * Fails closed: a leak becomes a server error, never a rendered price.
 */
export function assertPriceFree<T>(value: T, path = 'payload'): T {
  walk(value, path, PRICE_KEY, 'a price-free viewer');
  return value;
}

/** Same walk for MRP-only viewers (no view_dp, or presenting to a retail buyer / architect): no DP key may be present. */
export function assertNoDealerPrice<T>(value: T, path = 'payload'): T {
  walk(value, path, DP_KEY, 'an MRP-only viewer');
  return value;
}

/** Applies the right check for what this payload's viewer may see. Use at every boundary that ships product data. */
export function guardPricePayload<T>(value: T, access: PriceAccess, path = 'payload'): T {
  if (access === 'none') return assertPriceFree(value, path);
  if (access === 'mrp') return assertNoDealerPrice(value, path);
  return value;
}

function walk(value: unknown, path: string, re: RegExp, who: string) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => walk(v, `${path}[${i}]`, re, who));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'specs') continue;
      if (re.test(key)) throw new Error(`Price field "${key}" at ${path} must not reach ${who}`);
      walk(v, `${path}.${key}`, re, who);
    }
  }
}
