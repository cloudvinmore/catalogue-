/*
 * The thin bar under the top edge while a page is on its way. It is driven by one attribute on <html>, not React state: the
 * router starts a navigation inside a React transition, and a state update made there would only paint once the page arrived.
 * Client only; styled by `.nav-progress` in globals.css.
 */
/** Sent on `window` when a page change starts (NavProgress listens). */
export const NAV_START_EVENT = 'indfurn:nav-start';

let giveUp: ReturnType<typeof setTimeout> | undefined;
let clear: ReturnType<typeof setTimeout> | undefined;

export function startNavProgress(href: string) {
  const to = new URL(href, window.location.href);
  // Same page (a hash, or the current tab tapped again): nothing will change, so there is nothing to wait for.
  if (to.pathname === window.location.pathname && to.search === window.location.search) return;
  clearTimeout(clear);
  clearTimeout(giveUp);
  document.documentElement.dataset.nav = 'loading';
  // A redirect back to where we were never changes the address: do not leave the bar hanging.
  giveUp = setTimeout(endNavProgress, 15_000);
  window.dispatchEvent(new Event(NAV_START_EVENT));
}

export function endNavProgress() {
  const root = document.documentElement;
  if (root.dataset.nav !== 'loading') return;
  clearTimeout(giveUp);
  root.dataset.nav = 'done';
  clear = setTimeout(() => delete root.dataset.nav, 450);
}
