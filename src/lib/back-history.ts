/*
 * How many of the app's own screens sit behind this one in the browser history. Each history entry carries its own count, so it
 * survives a reload and back / forward: a push is one deeper than the screen it left, a replace keeps the count, and a full page
 * load (sign-in, lock, a scanned link, a cold start) begins at 0. The corner Back button steps back only above 0, so it never
 * steps out of the app. Loaded on every page, the public ID card included: name no screen of the app here.
 */
const KEY = '__backDepth';

export function backDepth(): number {
  const depth: unknown = window.history.state?.[KEY];
  return typeof depth === 'number' ? depth : 0;
}

/** Call once, before the router wraps the same two methods: its own history writes then pass through these. */
export function trackBackDepth() {
  const push = window.history.pushState.bind(window.history);
  const replace = window.history.replaceState.bind(window.history);
  window.history.pushState = (data, unused, url) => push({ ...data, [KEY]: backDepth() + 1 }, unused, url);
  window.history.replaceState = (data, unused, url) => replace({ ...data, [KEY]: backDepth() }, unused, url);
}
