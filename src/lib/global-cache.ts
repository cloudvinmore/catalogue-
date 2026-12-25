import 'server-only';
import { unstable_cache } from 'next/cache';
import { workUnitAsyncStorage } from 'next/dist/server/app-render/work-unit-async-storage.external';

/**
 * Shared cross-request Data Cache executed OUTSIDE the active page's render store, so unrelated
 * `revalidatePath('/', 'layout')` calls do not wipe it out. Use ONLY for non-sensitive global
 * metadata (e.g. `hero_banners`, `loose_piece_rule`) or authorized scalar counts — never for priced
 * rows, dealer-scoped rows, or user-specific data.
 */
export async function sharedOutsideRender<T>(
  keyParts: string[],
  seconds: number,
  read: () => Promise<T>,
  tags?: string[],
): Promise<T> {
  const cached = unstable_cache(
    read,
    [...keyParts, String(Math.floor(Date.now() / (seconds * 1000)))],
    { revalidate: seconds, ...(tags?.length ? { tags } : {}) },
  );
  return workUnitAsyncStorage.exit(cached);
}

const NO_ROW = 'setting-not-readable';

/**
 * One non-sensitive `app_settings` value, shared by everyone for 5 minutes. ONLY a row that was really read is kept: row
 * security hides a setting by returning no row, not an error, so a caller who may not read it (or a session that has just ended)
 * would otherwise hand "nothing" to everybody else until the window closed. No row or a failed read is null for this request alone.
 */
export async function sharedSetting(
  key: string,
  tag: string,
  read: () => PromiseLike<{ data: { value: unknown } | null; error: { message: string } | null }>,
): Promise<unknown> {
  try {
    return await sharedOutsideRender(
      ['global', 'setting', key],
      300,
      async () => {
        const { data, error } = await read();
        if (error) throw new Error(error.message);
        if (data?.value == null) throw new Error(NO_ROW);
        return data.value;
      },
      [tag],
    );
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message !== NO_ROW) console.error(`[settings] ${key}`, message);
    return null;
  }
}

export const HERO_BANNERS_CACHE_TAG = 'hero-banners';
export const LOOSE_PIECE_RULE_CACHE_TAG = 'loose-piece-rule';
export const PROMO_CATALOGUE_CACHE_TAG = 'promo-catalogue';
