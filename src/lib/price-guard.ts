import 'server-only';
import { canAccess, type PermissionSet } from '@/lib/auth/permissions';

const PRICE_KEY = /(^|_)(dp|mrp|price|prices|delta|gst|markup|rate|surcharge)(_|$)|price|cost|surcharge|loose_?pct/i;
const DP_KEY = /(^|_)dp(_|$)|dealer_?price/i;

/** What a payload may carry: no prices, MRP only, MRP + dealer price, or a dealer login's one display price. */
export type PriceAccess = 'none' | 'mrp' | 'dp' | 'display';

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

/** A dealer portal payload: the one `price` object is allowed; any other price, mrp, dp, markup, delta or tax-rate key is not. */
export function assertDisplayPriceOnly<T>(value: T, path = 'payload'): T {
  walk(value, path, PRICE_KEY, 'a dealer', 'price');
  return value;
}

/** Applies the right check for what this payload's viewer may see. Use at every boundary that ships product data. */
export function guardPricePayload<T>(value: T, access: PriceAccess, path = 'payload'): T {
  if (access === 'none') return assertPriceFree(value, path);
  if (access === 'mrp') return assertNoDealerPrice(value, path);
  if (access === 'display') return assertDisplayPriceOnly(value, path);
  return value;
}

function walk(value: unknown, path: string, re: RegExp, who: string, allowed?: string) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => walk(v, `${path}[${i}]`, re, who, allowed));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'specs') continue;
      if (key !== allowed && re.test(key)) throw new Error(`Price field "${key}" at ${path} must not reach ${who}`);
      walk(v, `${path}.${key}`, re, who, allowed);
    }
  }
}
