import { parseBrand } from '@/lib/catalogue-shared';

export const ADMIN_PRODUCTS_PATH = '/admin/products';

const ALLOWED_STATUSES = new Set([
  'published',
  'promotions',
  'out-of-stock',
  'pending-photos',
  'awaiting-approval',
  'changes-requested',
  'pending-pricing',
  'rejected',
  'missing-photos',
  'needs-angles',
  'inactive',
]);

export type ProductListFilters = {
  q?: string | null;
  brand?: string | null;
  category?: string | null;
  color?: string | null;
  status?: string | null;
  /** `'recent'` is the only stored value; A to Z is the default and never written. */
  sort?: string | null;
};

/** Canonical query string (with leading `?`) for `/admin/products`, or `''` when no filter is active. */
export function buildProductsFilterSearch(filters: ProductListFilters): string {
  const next = new URLSearchParams();
  const q = filters.q?.trim();
  if (q) next.set('q', q);
  const storedBrand = parseBrand(filters.brand);
  if (storedBrand) next.set('brand', storedBrand);
  if (filters.category) next.set('category', filters.category);
  const color = filters.color?.trim();
  if (color) next.set('color', color);
  const status = filters.status?.trim();
  if (status && status !== 'all' && ALLOWED_STATUSES.has(status)) next.set('status', status);
  if (filters.sort?.trim() === 'recent') next.set('sort', 'recent');
  return next.size ? `?${next}` : '';
}

/** `'/admin/products'` when unfiltered, or `'/admin/products?...'` when any filter is active. */
export function buildProductsReturnHref(filters: ProductListFilters): string {
  return `${ADMIN_PRODUCTS_PATH}${buildProductsFilterSearch(filters)}`;
}

/** Append `?returnTo=...` (or `&returnTo=...`) only when `returnHref` carries filters. */
export function withAdminProductsReturn(baseHref: string, returnHref: string): string {
  if (returnHref === ADMIN_PRODUCTS_PATH) return baseHref;
  const sep = baseHref.includes('?') ? '&' : '?';
  return `${baseHref}${sep}returnTo=${encodeURIComponent(returnHref)}`;
}

/**
 * Strictly validate a `returnTo` value pointing back to `/admin/products`.
 * Returns canonical `'/admin/products'` or `'/admin/products?...'` when valid, or `null` otherwise.
 * Rejects protocol URLs, `//...`, backslashes, control characters, hashes, other routes, and subpaths.
 */
export function parseAdminProductsReturn(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  if (/[\u0000-\u001f\u007f\\]/.test(raw)) return null;
  const trimmed = raw.trim();
  if (trimmed !== ADMIN_PRODUCTS_PATH && !trimmed.startsWith(`${ADMIN_PRODUCTS_PATH}?`)) return null;
  try {
    const url = new URL(trimmed, 'http://localhost');
    if (url.origin !== 'http://localhost') return null;
    if (url.pathname !== ADMIN_PRODUCTS_PATH) return null;
    if (url.hash) return null;
    return buildProductsReturnHref({
      q: url.searchParams.get('q'),
      brand: url.searchParams.get('brand'),
      category: url.searchParams.get('category'),
      color: url.searchParams.get('color'),
      status: url.searchParams.get('status'),
      sort: url.searchParams.get('sort'),
    });
  } catch {
    return null;
  }
}

/** Always returns a safe `/admin/products` path (falls back to `'/admin/products'`). */
export function safeAdminProductsReturn(raw: unknown): string {
  return parseAdminProductsReturn(raw) ?? ADMIN_PRODUCTS_PATH;
}
