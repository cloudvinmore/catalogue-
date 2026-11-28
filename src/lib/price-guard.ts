import 'server-only';

const PRICE_KEY = /(^|_)(dp|mrp|price|prices|delta|gst|markup|rate)(_|$)|price/i;

/**
 * Defence in depth for the warehouse rule: walks a payload that is about to be sent to a
 * price-free viewer and throws if any object key looks like a price field. Free-text spec
 * names (inside `specs`) are skipped because admins name those themselves.
 * Fails closed: a leak becomes a server error, never a rendered price.
 */
export function assertPriceFree<T>(value: T, path = 'payload'): T {
  walk(value, path);
  return value;
}

function walk(value: unknown, path: string) {
  if (Array.isArray(value)) {
    value.forEach((v, i) => walk(v, `${path}[${i}]`));
    return;
  }
  if (value && typeof value === 'object') {
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (key === 'specs') continue;
      if (PRICE_KEY.test(key)) throw new Error(`Price field "${key}" at ${path} must not reach a price-free viewer`);
      walk(v, `${path}.${key}`);
    }
  }
}
