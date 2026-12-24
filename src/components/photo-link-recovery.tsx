'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** Fired once per recovery, so a list that keeps its own cards can read their links again (`useLoadMore`). */
export const PHOTO_LINKS_EXPIRED = 'indfurn:photo-links-expired';

/** Signed product photos only: never a blob:, a public file, a staff portrait or complaint media. */
const SIGNED_PRODUCT_PHOTO = /\/(object|render\/image)\/sign\/product-images\/products\//;
const STAMP = 'indfurn_photo_refresh:';
/**
 * One refresh per page in this window. A fresh link works for at least 3 hours (`signed-url-cache`), so a page cannot expire
 * again inside it, and a photo that is really missing can never loop.
 */
const QUIET_MS = 60 * 60 * 1000;

/** True once per page per window. Without storage there is nothing to stop a loop, so it says no. */
function claimRefresh(path: string): boolean {
  try {
    const last = Number(sessionStorage.getItem(STAMP + path)) || 0;
    if (Date.now() - last < QUIET_MS) return false;
    sessionStorage.setItem(STAMP + path, String(Date.now()));
    return true;
  } catch {
    return false;
  }
}

/**
 * A page left open for hours holds signed photo links that have expired. When one fails to load, ask the server for the page
 * again (fresh links), once. Mounted by the signed-in shells; it covers every <img> of a product photo.
 */
export function PhotoLinkRecovery() {
  const router = useRouter();

  useEffect(() => {
    const check = (el: EventTarget | null) => {
      if (!(el instanceof HTMLImageElement) || !SIGNED_PRODUCT_PHOTO.test(el.src)) return;
      // Offline is not an expired link, and must not use up the one refresh.
      if (navigator.onLine === false || !claimRefresh(window.location.pathname)) return;
      router.refresh();
      window.dispatchEvent(new Event(PHOTO_LINKS_EXPIRED));
    };
    // `error` does not bubble: listen on the way down.
    const onError = (e: Event) => check(e.target);
    document.addEventListener('error', onError, true);
    // Images that had already failed before this mounted.
    for (const img of document.images) if (img.complete && img.naturalWidth === 0) check(img);
    return () => document.removeEventListener('error', onError, true);
  }, [router]);

  return null;
}
