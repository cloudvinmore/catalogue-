'use server';

import { revalidatePath } from 'next/cache';
import { getBrandView, getViewer } from '@/lib/catalogue';
import { isShowroomClosed } from '@/lib/auth/permissions';
import { authorizePermission } from '@/lib/auth/session';
import { getShowcase, getSlideshowPreview, resolveSlideshow } from '@/lib/kiosk';
import { clearSlideshowFilter, readSlideshowFilter, saveSlideshowFilter } from '@/lib/kiosk-cookie';
import type { ShowcasePayload, SlideshowFilter, SlideshowPreviewPayload } from '@/lib/kiosk-shared';

const SHOWROOM_REFUSED = 'Showroom slideshow is not available for your account.';

/**
 * The idle showcase's products. Called from whatever screen went quiet (no slideshow filters applied).
 * The client sends NOTHING: the catalogue is read from the session. Price-free for every role.
 */
export async function loadShowcase(): Promise<{ ok: true; data: ShowcasePayload } | { ok: false; error: string }> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  if (isShowroomClosed(auth.profile)) return { ok: false, error: SHOWROOM_REFUSED };
  try {
    return { ok: true, data: await getShowcase(await getBrandView()) };
  } catch (e) {
    console.error('[showcase]', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to load the showroom slideshow.' };
  }
}

/**
 * Live filter options and exact match count for the Slideshow setup dialog.
 * Uses the exact same server resolver as `/kiosk`. When `rawFilter` is omitted/null, seeds
 * from the signed HttpOnly slideshow filter cookie (if valid for this user).
 */
export async function previewSlideshowAction(
  rawFilter: unknown = null,
): Promise<{ ok: true; filter: SlideshowFilter; preview: SlideshowPreviewPayload } | { ok: false; error: string }> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  if (isShowroomClosed(auth.profile)) return { ok: false, error: SHOWROOM_REFUSED };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: 'You have been signed out. Please sign in again.' };

  try {
    const input = rawFilter === null || rawFilter === undefined ? await readSlideshowFilter(auth.profile.id) : rawFilter;
    const { filter, preview } = await getSlideshowPreview(viewer, input);
    return { ok: true, filter, preview };
  } catch (e) {
    console.error('[slideshow-preview]', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to load slideshow filters. Please try again.' };
  }
}

/**
 * Validates and persists the slideshow filter in a signed HttpOnly cookie bound to this user.
 * Refuses to start when 0 products match the filters under the caller's live permissions and brand lock.
 */
export async function startSlideshowAction(
  rawFilter: unknown,
): Promise<{ ok: true; total: number } | { ok: false; error: string }> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  if (isShowroomClosed(auth.profile)) return { ok: false, error: SHOWROOM_REFUSED };
  const viewer = await getViewer();
  if (!viewer) return { ok: false, error: 'You have been signed out. Please sign in again.' };

  try {
    const resolved = await resolveSlideshow(viewer, rawFilter);
    if (resolved.preview.total === 0) {
      return { ok: false, error: 'No products match these filters.' };
    }
    await saveSlideshowFilter(auth.profile.id, resolved.filter);
    revalidatePath('/kiosk');
    return { ok: true, total: resolved.preview.total };
  } catch (e) {
    console.error('[slideshow-start]', e instanceof Error ? e.message : e);
    return { ok: false, error: 'Unable to start the showroom slideshow. Please try again.' };
  }
}

/** Clears the saved slideshow filter cookie for the current browser. */
export async function clearSlideshowFilterAction(): Promise<{ ok: true } | { ok: false; error: string }> {
  const auth = await authorizePermission('view_catalogue');
  if (!auth.ok) return auth;
  if (isShowroomClosed(auth.profile)) return { ok: false, error: SHOWROOM_REFUSED };
  await clearSlideshowFilter();
  revalidatePath('/kiosk');
  return { ok: true };
}
